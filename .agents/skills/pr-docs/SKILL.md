---

name: pr-docs
description: Review the documentation impact of a pull request before opening it or updating it for review.
---

Read the PR diff against the current base branch and the decisions recorded in the PR or discussion. Follow each changed behavior to the documents where a reader learns about it.

- Update the root README for changes to setup, build, test, deployment or usage commands.
- Update the V1 design for service behavior and architecture. Keep deployed behavior and proposals clearly labeled. Update the matching Excalidraw scene and SVG preview when a diagram changes.
- Update the roadmap for changes to scope or milestone status, the contracts for request or response changes, and the schema and retry notes for persistence changes.
- Check overlapping edits on the base branch before pushing. Resolve routine Git and documentation conflicts on the PR branch using the latest agreed decision. Verify current behavior against code, migrations and tests. Ask for a decision if two requirements still conflict.
- Open the changed links, check diagrams against the text, and record which docs changed in the PR description. If the change has no documentation impact, explain why in one sentence.
