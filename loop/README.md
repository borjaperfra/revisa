# The loop: so the web reviews itself

Two GitHub Actions workflows that run `scripts/revisa.mjs` with no one launching it. They use no AI or API keys: only Node and the Chrome that GitHub's machines already have.

| Workflow | When | What it does |
| --- | --- | --- |
| `revisa-pr.yml` | after the PR preview is published | reviews the preview and the PR code, compares them with production and leaves the traffic light as a PR comment (one per PR, updated on each push), with screenshots of production and of the PR on a phone and a computer |
| `revisa.yml` | every Monday and after every release to production | reviews the production web, saves the history in the `revisa-historial` branch and, **only if something changed**, says so in an issue labelled `revisa` |

Both download a published version of revisa (`REVISA_VERSION: v1.0.0`): nothing to copy into your repo, and updating is changing that number.

## Install it

1. Add a `.revisa.json` at the repo root with the pages to measure and the private areas (format in `SKILL.md`, section 2). The workflows read nothing else.
2. Copy the two workflows into `.github/workflows/` and change the values marked `⚙`:
   - in `revisa-pr.yml`: the name of the workflow that publishes the preview, the preview URL with `{N}` in place of the PR number, the production URL and the pages to screenshot;
   - in `revisa.yml`: the production URL, the name of the workflow that publishes it and, if it does not always publish to production, the job that does;
   - in both, `IDIOMA` (`es` or `en`) for the language of the comments.
3. Optional: a `PSI_API_KEY` secret (a [free PageSpeed Insights key](https://developers.google.com/speed/docs/insights/v5/get-started)) to add the speed real visitors see.

`workflow_run` workflows only run once they are on the main branch: they start working after the merge.

The screenshots are kept in a `revisa-capturas` branch (one folder per PR) so the comment can show them. In a private repo only people with access to it can see them.

If your repo has no previews per PR, point `PREVIEW_URL` at production and add `--lighthouse off`: it reviews the PR code and the production web.
