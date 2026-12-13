"""Scoped, read-only Neo4j traversal plus idempotent ingestion of curated graph fixtures."""

import json
from pathlib import Path
from typing import Any

from neo4j import AsyncGraphDatabase

from app.shared import ActorScope


class Neo4jGraphStore:
    def __init__(self, uri: str, user: str, password: str, database: str = "neo4j"):
        self._driver = AsyncGraphDatabase.driver(uri, auth=(user, password))
        self._database = database

    async def close(self) -> None:
        await self._driver.close()

    async def ready(self) -> None:
        await self._driver.verify_connectivity()

    async def load_fixtures(self, directory: Path, project_map: dict[str, str]) -> int:
        nodes_path, edges_path = (
            directory / "nodes.jsonl",
            directory / "relationships.jsonl",
        )
        if not nodes_path.is_file() or not edges_path.is_file():
            return 0
        nodes = [json.loads(line) for line in nodes_path.read_text().splitlines() if line.strip()]
        edges = [json.loads(line) for line in edges_path.read_text().splitlines() if line.strip()]
        for node in nodes:
            node["project_id"] = project_map.get(node["project_id"], node["project_id"])
            node["node_type"] = node.pop("label")
        node_ids = {node["id"] for node in nodes}
        edges = [
            edge for edge in edges if edge["source"] in node_ids and edge["target"] in node_ids
        ]
        async with self._driver.session(database=self._database) as session:
            await session.run(
                "CREATE CONSTRAINT devflow_entity_scope IF NOT EXISTS FOR (n:DevFlowEntity) "
                "REQUIRE (n.tenant_id, n.project_id, n.entity_id) IS UNIQUE"
            )
            await session.run(
                "CREATE CONSTRAINT devflow_relation_scope IF NOT EXISTS FOR (r:DevFlowRelation) "
                "REQUIRE (r.tenant_id, r.project_id, r.relation_id) IS UNIQUE"
            )
            await session.run(
                "UNWIND $nodes AS row MERGE (n:DevFlowEntity {tenant_id:row.tenant_id, "
                "project_id:row.project_id, entity_id:row.id}) SET n += row",
                nodes=nodes,
            )
            for edge in edges:
                source = next(n for n in nodes if n["id"] == edge["source"])
                edge.update(tenant_id=source["tenant_id"], project_id=source["project_id"])
                edge["approved"] = edge.get("verification_status") == "VERIFIED"
            await session.run(
                "UNWIND $edges AS row MATCH (a:DevFlowEntity {tenant_id:row.tenant_id, "
                "project_id:row.project_id, entity_id:row.source}) MATCH (b:DevFlowEntity "
                "{tenant_id:row.tenant_id, project_id:row.project_id, entity_id:row.target}) "
                "MERGE (r:DevFlowRelation {tenant_id:row.tenant_id, project_id:row.project_id, "
                "relation_id:row.id}) SET r += row MERGE (a)-[:RELATION {relation_id:row.id}]->(b)",
                edges=edges,
            )
        return len(nodes) + len(edges)

    async def neighbors(
        self, entity_ids: tuple[str, ...], scope: ActorScope, depth: int = 1
    ) -> list[dict[str, Any]]:
        if not 1 <= depth <= 3 or not 1 <= len(entity_ids) <= 10:
            raise ValueError("graph_traversal_limits_invalid")
        # The only interpolated value is a validated small integer; labels and relationship
        # types remain fixed constants. All identity/scope values are query parameters.
        query = f"""
MATCH p=(start:DevFlowEntity)-[:RELATION*1..{depth}]->(target:DevFlowEntity)
WHERE start.entity_id IN $entity_ids
  AND start.tenant_id=$tenant_id AND start.project_id=$project_id
  AND ALL(n IN nodes(p) WHERE n.tenant_id=$tenant_id AND n.project_id=$project_id)
  AND ALL(rel IN relationships(p) WHERE EXISTS {{
    MATCH (r:DevFlowRelation {{relation_id:rel.relation_id, tenant_id:$tenant_id,
      project_id:$project_id}}) WHERE r.approved=true
  }})
RETURN [n IN nodes(p) | n.entity_id] AS path_ids,
       [rel IN relationships(p) | rel.relation_id] AS relation_ids
ORDER BY path_ids LIMIT 50
"""
        async with self._driver.session(database=self._database) as session:
            result = await session.run(
                query,
                entity_ids=list(set(entity_ids)),
                tenant_id=scope.tenant_id,
                project_id=scope.project_id,
            )
            records = await result.data()
            relation_ids = sorted(
                {relation_id for record in records for relation_id in record["relation_ids"]}
            )
            relation_records = []
            if relation_ids:
                relation_result = await session.run(
                    "MATCH (r:DevFlowRelation) WHERE r.relation_id IN $relation_ids "
                    "AND r.tenant_id=$tenant_id AND r.project_id=$project_id "
                    "RETURN r.relation_id AS id, r.type AS type, r.provenance AS provenance",
                    relation_ids=relation_ids,
                    tenant_id=scope.tenant_id,
                    project_id=scope.project_id,
                )
                relation_records = await relation_result.data()
        relations_by_id = {record["id"]: record for record in relation_records}
        return [
            {
                "path_ids": tuple(record["path_ids"]),
                "relation_types": tuple(
                    relations_by_id[relation_id]["type"] for relation_id in record["relation_ids"]
                ),
                "provenance": tuple(
                    relations_by_id[relation_id]["provenance"]
                    for relation_id in record["relation_ids"]
                ),
                "verified": True,
            }
            for record in records
        ]
