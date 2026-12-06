from collections import deque
from dataclasses import dataclass
from typing import Protocol

from app.retrieval import EvidenceAuthorizer
from app.shared import ActorScope, EvidenceReference


@dataclass(frozen=True)
class GraphEdge:
    source_entity_id: str
    target_entity_id: str
    relation_type: str
    tenant_id: str
    project_id: str
    evidence: EvidenceReference
    approved: bool = True
    inferred: bool = False


@dataclass(frozen=True)
class GraphEvidence:
    entity_id: str
    path_ids: tuple[str, ...]
    relation_types: tuple[str, ...]
    source_refs: tuple[EvidenceReference, ...]
    verified: bool


class GraphReaderPort(Protocol):
    async def neighbors(
        self, entity_ids: tuple[str, ...], scope: ActorScope, depth: int = 1
    ) -> tuple[GraphEvidence, ...]: ...


class InMemoryGraphReader:
    """B0 read-only directed traversal. No Cypher, writes or inferred-fact promotion."""

    def __init__(self, edges: tuple[GraphEdge, ...], authorizer: EvidenceAuthorizer) -> None:
        self._edges = tuple(
            sorted(edges, key=lambda edge: (edge.source_entity_id, edge.target_entity_id))
        )
        self._authorizer = authorizer

    async def neighbors(
        self, entity_ids: tuple[str, ...], scope: ActorScope, depth: int = 1
    ) -> tuple[GraphEvidence, ...]:
        if "graph.read" not in scope.capabilities:
            raise PermissionError("graph_read_denied")
        if not 1 <= depth <= 3 or not 1 <= len(entity_ids) <= 10:
            raise ValueError("graph_traversal_limits_invalid")
        queue: deque[
            tuple[str, tuple[str, ...], tuple[str, ...], tuple[EvidenceReference, ...], bool]
        ] = deque((entity, (entity,), (), (), True) for entity in sorted(set(entity_ids)))
        results: list[GraphEvidence] = []
        while queue and len(results) < 50:
            current, path, relations, references, verified = queue.popleft()
            if len(relations) >= depth:
                continue
            for edge in self._edges:
                if (
                    edge.source_entity_id != current
                    or edge.target_entity_id in path
                    or edge.tenant_id != scope.tenant_id
                    or edge.project_id != scope.project_id
                    or not edge.approved
                    or not self._authorizer.authorized(edge.evidence, scope)
                ):
                    continue
                next_path = (*path, edge.target_entity_id)
                next_relations = (*relations, edge.relation_type)
                next_references = (*references, edge.evidence)
                next_verified = verified and not edge.inferred
                results.append(
                    GraphEvidence(
                        edge.target_entity_id,
                        next_path,
                        next_relations,
                        next_references,
                        next_verified,
                    )
                )
                if len(results) >= 50:
                    break
                queue.append(
                    (
                        edge.target_entity_id,
                        next_path,
                        next_relations,
                        next_references,
                        next_verified,
                    )
                )
        return tuple(results)


__all__ = ["GraphEdge", "GraphEvidence", "GraphReaderPort", "InMemoryGraphReader"]
