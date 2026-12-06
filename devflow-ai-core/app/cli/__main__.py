"""Run developer commands with ``python -m app.cli COMMAND``."""

import argparse
import asyncio
import json


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name, description in {
        "evaluate": "Evaluate synthetic retrieval or verify a pinned external dataset",
        "evaluate-sdlc": "Evaluate the pinned SDLC cases",
        "evaluate-copilot": "Evaluate the pinned Copilot cases with the mock provider",
        "contracts": "Export or check the SDLC wire schemas",
        "ingest-demo": "Run authorized mock ingestion once",
    }.items():
        commands.add_parser(name, help=description, add_help=False)
    args, remaining = parser.parse_known_args()
    match args.command:
        case "evaluate":
            from app.cli.retrieval_evaluation import main as evaluate

            evaluate(remaining)
        case "evaluate-sdlc":
            from app.cli.workflow_evaluation import main as evaluate_sdlc

            evaluate_sdlc(remaining)
        case "evaluate-copilot":
            from app.cli.copilot_evaluation import main as evaluate_copilot

            evaluate_copilot(remaining)
        case "contracts":
            from app.cli.schema_export import main as contracts

            contracts(remaining)
        case "ingest-demo":
            from app.ingestion.mock_ingestion import run_mock_ingestion

            demo = argparse.ArgumentParser(description="Run authorized mock ingestion once")
            demo.parse_args(remaining)
            print(json.dumps(asyncio.run(run_mock_ingestion()), sort_keys=True))


if __name__ == "__main__":
    main()
