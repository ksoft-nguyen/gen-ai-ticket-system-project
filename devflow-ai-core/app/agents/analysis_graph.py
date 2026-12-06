from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from app.agents.analysis_runner import AnalysisPipeline


class State(TypedDict):
    pipeline: AnalysisPipeline


class GenericAnalysisGraph:
    async def execute(self, pipeline: AnalysisPipeline) -> None:
        async def screen(state: State) -> dict[str, object]:
            await state["pipeline"].screen()
            return {}

        async def retrieve(state: State) -> dict[str, object]:
            await state["pipeline"].retrieve()
            return {}

        async def reason(state: State) -> dict[str, object]:
            await state["pipeline"].reason()
            return {}

        async def finish(state: State) -> dict[str, object]:
            await state["pipeline"].finish()
            return {}

        builder = StateGraph(State)
        builder.add_node("screen", screen)
        builder.add_node("retrieve", retrieve)
        builder.add_node("reason", reason)
        builder.add_node("finish", finish)
        builder.add_edge(START, "screen")
        builder.add_edge("screen", "retrieve")
        builder.add_edge("retrieve", "reason")
        builder.add_conditional_edges(
            "reason",
            lambda state: "finish" if state["pipeline"].output is not None else "reason",
            {"reason": "reason", "finish": "finish"},
        )
        builder.add_edge("finish", END)
        await builder.compile().ainvoke(
            {"pipeline": pipeline}, {"recursion_limit": 2 * pipeline.policy.max_steps + 4}
        )
