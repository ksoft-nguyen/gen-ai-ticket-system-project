"""Bounded LangGraph adapter for one AI attempt, never a human approval wait."""

from typing import cast

from langgraph.graph import END, START, StateGraph

from app.sdlc.workflow_contracts import Stage, State


class StageNode:
    def __init__(self, operation: Stage) -> None:
        self.operation = operation

    async def __call__(self, state: State) -> dict[str, object]:
        return await self.operation(state)


class BoundedSdlcGraph:
    async def execute(self, state: State, stages: list[tuple[str, Stage]]) -> State:
        if not 1 <= len(stages) <= 6:
            raise ValueError("Invalid bounded stage count")
        builder = StateGraph(State)
        previous = START
        for name, operation in stages:
            builder.add_node(name, StageNode(operation))
            builder.add_edge(previous, name)
            previous = name
        builder.add_edge(previous, END)
        return cast(State, await builder.compile().ainvoke(state, {"recursion_limit": 8}))
