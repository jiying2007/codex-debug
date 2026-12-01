# Promotion Repository Governance

Active promotion requires repository governance to be a machine-verifiable fact, not a checklist assertion.

## Development versus promotion

Ordinary development CI and `promotion_mode=false` calibration do **not** require protected main so the development line can continue while repository administration is being configured.

`promotion_mode=true` fails before historical Qualification or model execution unless both a reviewed governance lock and a matching live GitHub repository ruleset are present.

## Why a governance lock is required

GitHub's Rulesets REST API deliberately hides `bypass_actors` unless the caller has write access to the ruleset. The normal Promotion Model Evaluation `GITHUB_TOKEN` is intentionally low privilege and must not receive repository Administration write authority merely to inspect governance.

Therefore a missing `bypass_actors` property must never be interpreted as an empty bypass list.

The contract uses two phases:

1. **Administrator review phase.** After the main ruleset is created, an administrator exports the complete ruleset JSON with an identity that can see `bypass_actors`. `scripts/promotion-repository-governance-lock.js` refuses snapshots where that property is hidden, non-array, or non-empty. It writes a separate reviewed candidate lock binding the ruleset id, name, `updated_at`, full admin-snapshot digest and the low-privilege/public projection digest.
2. **Promotion runtime phase.** The workflow never receives the administrator credential. It reads only the checked-in reviewed lock plus the live low-privilege Rulesets API. The ruleset id, `updated_at`, target/enforcement/rules and public projection digest must still match the reviewed lock exactly.

Any later ruleset edit invalidates the lock and requires a new administrator snapshot/review. This includes a bypass-actor change because it changes the reviewed ruleset version/update marker; if a runtime token unexpectedly can see non-empty bypass actors, the verifier also rejects them directly.

The development lock at `quality/promotion-repository-governance-lock.json` initially used `reviewed=false` and `ruleset=null`. The administrator-reviewed lock now records Ruleset `27347666`, revision `2026-12-01T18:01:19.858+08:00`, and its exact public projection and administrator snapshot digests. This completes the checked-in governance evidence input only; it does not establish same-run live governance, calibration, admission, lifecycle activation or release authority.

## Required main ruleset

The administrator-reviewed ruleset must be an **active branch ruleset** that protects the stable explicit ref `refs/heads/main` with:

- `conditions.ref_name.include=["refs/heads/main"]` (or another stable explicit/wildcard rule that actually covers main);
- no `~DEFAULT_BRANCH` token in either the include or exclude set;
- the ruleset must be owned by the exact repository (`source_type=Repository`, `source=owner/name`); malformed conditions and duplicate rule types are rejected;
- the supported branch proof uses literal refs, `~ALL`, and single `*`/`?` wildcards with GitHub's `FNM_PATHNAME` behavior (no matching `/`); complex globstar, character-set or otherwise unknown patterns in either include or exclude fail closed instead of being treated as a nonmatch;
- `pull_request`;
- `pull_request.parameters.dismiss_stale_reviews_on_push=true`;
- `required_status_checks` containing exact context `CI Gate` **exactly once**;
- that `CI Gate` entry must set `integration_id=15368`, the GitHub Actions App that produces the repository's real `CI Gate` check-run;
- `required_status_checks.parameters.strict_required_status_checks_policy=true`;
- `non_fast_forward`;
- `deletion`;
- `bypass_actors=[]` in the administrator-visible snapshot.

Promotion governance deliberately rejects `~DEFAULT_BRANCH`. GitHub resolves that token dynamically against the repository's current default branch. If the repository default branch were ever renamed away from `main`, a ruleset using `~DEFAULT_BRANCH` could silently stop protecting main without the ruleset JSON itself changing. The reviewed lock therefore requires stable explicit main targeting rather than inferring default-branch identity from the branch being checked.

See [GitHub Ruleset fnmatch syntax](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository#using-fnmatch-syntax). This intentionally conservative subset is a promotion proof, not a full GitHub fnmatch engine. Prefer the exact explicit main ref for promotion.

The integration binding matters because GitHub Rulesets otherwise permit a required status check to accept a matching context from any source. Promotion requires the aggregate `CI Gate` specifically from GitHub Actions, not merely any status/check named `CI Gate`. The reviewed public-projection digest includes the `integration_id`, so changing or removing the expected source invalidates the Governance Lock.

## Creating the reviewed lock

After creating the ruleset, export its full detail with an administrator identity, for example:

```bash
gh api repos/jiying2007/codex-debug/rulesets/<RULESET_ID> > /tmp/codex-debug-ruleset.json
node scripts/promotion-repository-governance-lock.js \
  --repository jiying2007/codex-debug \
  --branch main \
  --required-check 'CI Gate' \
  --admin-snapshot /tmp/codex-debug-ruleset.json \
  --output PROMOTION_REPOSITORY_GOVERNANCE_LOCK.candidate.json
```

Review the generated candidate in a normal PR before replacing the checked-in draft lock. Never generate the lock inside GitHub Actions and never place an Administration-write token in the promotion workflow.

## Operator bootstrap

`scripts/promotion-authority-bootstrap.js` is the supported operator bridge for the two actions that intentionally require credentials/authority outside the low-privilege ChatGPT/GitHub-App surface. It does not grant promotion authority and is **dry-run by default**:

```bash
node scripts/promotion-authority-bootstrap.js
```

The dry run prints the exact Ruleset payload, required acknowledgement flags, lock candidate path and calibration `gh workflow run` arguments without invoking `gh` or mutating GitHub. The generated Ruleset payload targets `refs/heads/main` explicitly and binds `CI Gate` to GitHub Actions with `integration_id=15368`.

To create the required Ruleset when it does not exist, re-read its administrator-visible detail and generate a Governance Lock candidate:

```bash
node scripts/promotion-authority-bootstrap.js \
  --apply-ruleset \
  --acknowledge-ruleset-change
```

This operation is fail closed:

- a same-name existing Ruleset is validated and never silently patched;
- multiple same-name Rulesets are rejected as ambiguous;
- if a differently named active Ruleset already covers (or dynamically targets) main, creation refuses; explicitly select its name or use the in-place repair path;
- an inventory that may be truncated is rejected rather than assuming the Ruleset is absent;
- a hidden, malformed or non-empty `bypass_actors` surface is rejected;
- dynamic `~DEFAULT_BRANCH` targeting is rejected; promotion requires stable explicit main coverage;
- a `CI Gate` entry with no expected source, the wrong `integration_id`, or duplicate matching entries is rejected;
- weak rule semantics are rejected by Governance Lock generation;
- the only file written is `PROMOTION_REPOSITORY_GOVERNANCE_LOCK.candidate.json` (or the explicit `--lock-output` path);
- the checked-in lock is never replaced, committed or merged automatically.

### Repair an already-installed main protection Ruleset

Do not create a parallel Ruleset just because its name differs from the bootstrap default. Read the administrator-visible existing rule, review its exact `id`, `name`, and `updated_at`, then use the explicit in-place repair path:

```bash
node scripts/promotion-authority-bootstrap.js \
  --ruleset-name 'EXISTING_RULESET_NAME' \
  --repair-ruleset-id EXISTING_RULESET_ID \
  --expected-ruleset-updated-at 'REVIEWED_UPDATED_AT' \
  --apply-ruleset \
  --acknowledge-ruleset-change
```

The operator must exclude concurrent administrator edits while running this command. The script checks the exact repository, current default branch `main`, Ruleset id/name/update marker, active branch scope and administrator-visible zero bypass actors; re-reads the complete snapshot immediately before the update; changes only the exact `~DEFAULT_BRANCH` include to `refs/heads/main` and enables `dismiss_stale_reviews_on_push`; preserves all other rules and parameters; and compares the re-read live configuration to the proposed payload before generating a lock candidate. Broader scope, exclusions, duplicate rules, stale revisions, missing protection, unexpected server normalization, or hidden bypass actors are rejected. The GitHub Rulesets update is not an atomic compare-and-swap; a concurrent administrator must not edit the Ruleset during repair. A successful update is not automatically rolled back if subsequent verification fails. Inspect live state and generate a fresh reviewed candidate instead of blindly retrying.

The output must be a new file. Existing files, symlinks and the checked-in Governance Lock are refused before any GitHub request; a final exclusive write prevents an output-path race from overwriting data.

The script uses the operator's locally authenticated `gh` process and does not accept, print or persist GitHub/OpenAI secrets.

The first real calibration is a separate explicit action and is always fixed to `promotion_mode=false`:

```bash
node scripts/promotion-authority-bootstrap.js \
  --trigger-calibration \
  --acknowledge-historical-execution
```

It dispatches `promotion-model-eval.yml` on `main` with `codex_version=latest`, empty model/verifier overrides and explicit historical-execution acknowledgement. Optional `--codex-version x.y.z`, `--model`, and `--verifier-model` values are passed only as workflow inputs. OpenAI mode requires `CODEX_DEBUG_CANARY_OPENAI_API_KEY`; compatible mode requires `CODEX_DEBUG_CANARY_PROVIDER_API_KEY` plus the exact administrator-configured HTTPS `CODEX_DEBUG_CANARY_PROVIDER_BASE_URL` Actions variable. There is no shared secret fallback. The script never reads or forwards the repository model secret; GitHub Actions resolves the protected secret inside the live-model step.

Both actions may be requested in one operator invocation by supplying both action/acknowledgement pairs. The calibration remains non-authoritative even if the Ruleset was just created because the reviewed lock still requires a normal PR + exact-head/main CI before `promotion_mode=true` can pass.

## Runtime receipt

For `promotion_mode=true`, `.github/workflows/promotion-model-eval.yml` copies the exact checked-in lock to `PROMOTION_REPOSITORY_GOVERNANCE_LOCK.json`, queries the live repository Rulesets API with its normal low-privilege GitHub token, and emits `PROMOTION_REPOSITORY_GOVERNANCE.json`.

The receipt binds:

- repository and branch;
- exact workflow source SHA;
- required status-check name;
- exact governance-lock digest;
- workflow run context;
- satisfying ruleset id/name/update marker, required checks and live public-projection digest;
- readiness/gaps;
- a self digest.

Both the lock sidecar and runtime receipt are retained with promotion artifacts. Neither grants lifecycle/release authority by itself; they prove that the repository governance reviewed by an administrator had not drifted at the time of the promotion run.

## Credential boundary

`GITHUB_TOKEN` is scoped only to the live governance step. It is not present during historical Qualification/reproduction. `OPENAI_API_KEY` remains scoped only to the live-model step. No administrator token is accepted by the promotion workflow.

## Current development state

The existing Ruleset has been repaired in place by the repository administrator and the reviewed lock records the live snapshot. `promotion_mode=true` still requires a matching same-run live Governance Receipt and every other admission prerequisite. A changed or absent rule must fail closed; `promotion_mode=false` calibration remains intentionally available with an independent protected model credential.
