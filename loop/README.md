# The loop: so the web reviews itself

Two GitHub Actions workflows that run `scripts/revisa.mjs` with no one launching it. They use no AI or API keys: only Node and the Chrome that GitHub's machines already have.

| Workflow | When | What it does |
| --- | --- | --- |
| `revisa-pr.yml` | after the PR preview is published | reviews the preview and the PR code, compares them with production and leaves the traffic light as a PR comment (one per PR, updated on each push) |
| `revisa.yml` | every Monday and after every release to production | reviews the production web, saves the history in the `revisa-historial` branch and, **only if something changed**, says so in an issue labelled `revisa` |

## Install it

1. Copy `scripts/revisa.mjs` and `scripts/textos.mjs` into `.github/revisa/` in your repo.
2. Add a `.revisa.json` at the repo root with the pages to measure and the private areas (format in `SKILL.md`, section 2). The workflows read nothing else.
3. Copy the two workflows into `.github/workflows/` and change the values marked `⚙`:
   - in `revisa-pr.yml`: the name of the workflow that publishes the preview and the preview URL with `{N}` in place of the PR number;
   - in `revisa.yml`: the production URL, the name of the workflow that publishes it and, if it does not always publish to production, the job that does.
4. Optional: a `PSI_API_KEY` secret (a free PageSpeed Insights key) to add the speed real visitors see.

`workflow_run` workflows only run once they are on the main branch: they start working after the merge.

If your repo has no previews per PR, point `PREVIEW_URL` at production and add `--lighthouse off`: it reviews the PR code and the production web.
