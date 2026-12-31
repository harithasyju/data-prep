# DataPrep quality gate

Validate one or more UTF-8, comma-delimited CSVs against a DataPrep Studio v1 contract on a Linux GitHub runner. The composite action calls the existing Python CLI's validate entry point once per dataset. It emits only fixed status text and aggregate counts. No container, service, secrets, package publication or Marketplace registration is needed.

## Start with a manifest

Use an isolated GitHub-hosted Ubuntu job with Python 3.11–3.13 on PATH. After checkout and Python setup, add this step. Pin the entire action repository to a reviewed full commit SHA. The example pins the first action implementation, including the exact CLI sources.

```yaml
- uses: harithasyju/data-prep/actions/data-quality@1a02b22f307933973183434e65dd2185d891ae7c
```

By default the action reads dataprep.json from the workspace root. For example, use this file with the synthetic data in this repository.

```json
{
  "datasets": ["actions/data-quality/examples/data/good.csv", "actions/data-quality/examples/data/more.csv"],
  "contract": "actions/data-quality/examples/data/contract.json",
  "report-dir": "quality-results"
}
```

The manifest is JSON, capped at 65,536 bytes with unique keys. Set the **manifest** input to change its path. All paths are relative to GITHUB_WORKSPACE, even for nested manifests. Use a non-sensitive manifest name. GitHub can display action inputs and environment values in the run log. A manifest avoids passing the file list as workflow inputs. Keep sensitive data and credentials out of public repositories.

Alternatively supply direct inputs for public paths. **datasets** is a JSON array encoded as a string, even for one file. **contract** is required in direct mode. **report-dir** defaults to dataprep-reports in both modes. Do not mix manifest and direct inputs.

```yaml
- uses: harithasyju/data-prep/actions/data-quality@1a02b22f307933973183434e65dd2185d891ae7c
  with:
    datasets: '["actions/data-quality/examples/data/good.csv"]'
    contract: actions/data-quality/examples/data/contract.json
    report-dir: checks
```

### Complete workflows

Copy [the pull request example](examples/pull-request.yml) or [the scheduled example](examples/scheduled.yml) into .github/workflows in the consumer repository. Copy the synthetic examples directory to the same location first or adjust the manifests for your data. The PR example expects the policy files to exist on the base branch before use. It reads the manifest and contract from the base SHA and the proposed CSVs from the PR merge checkout. The Monday schedule is an inactive example in this repository. It runs at 05:17 UTC when installed on the default branch. Both workflows have read-only contents access, disable persisted checkout credentials, set timeouts and propagate failure.

## Decision and output contract

Input order defines dataset numbers starting at 1. Supply 1–100 distinct files. No globs, shell syntax, absolute paths, hidden components, empty components, links, special files or parent traversal. Each component starts with an ASCII letter, digit or underscore. Remaining characters may also include dots, spaces and hyphens. No trailing space or dot. Components are limited to 200 characters and paths to 1,024. The output directory must be new with an existing parent. Never pre-create it or reuse it across steps.

| Exit and action output exit-code | Meaning |
|---|---|
| 0 | Every rule active, no reported violations |
| 1 | At least one validation failure or inactive rule |
| 2 | Invalid configuration, unsupported path, duplicate request, empty contract, unreadable format or CLI input limit |
| 3 | Runtime, package, file publication or runner channel failure |

The highest code wins. Startup failures outside the adapter and runner cancellation can give other statuses or no output. Treat the step outcome as authoritative. Never set continue-on-error on a required gate. The test harness alone uses it to assert a deliberate failure.

A missing header deactivates a value rule in the standalone CLI. CI treats that as failure to prevent schema drift giving a green check. The CLI itself is unchanged. Present rules check headers. A rule can be active with zero checked values, including on a header-only file. The action does not require a minimum row count. Use required rules for cell completeness. See [the CLI limits and semantics](../../packages/dataprep-cli/README.md), including 15 MiB per input, 150 columns, 100,000 rows and bounded uniqueness tracking. Files are processed sequentially with independent validation state. Duplicates are checked within each file.

For a valid request envelope, invalid or absent files each receive their own error entry. Processing continues through the list. Configuration failures before enumeration, including an invalid report destination, fail the whole request. Reports may be missing or incomplete on setup, cancellation or runtime failure. Never consume stale or partial files after such a failure.

* **results.json** uses kind dataprep-ci, integer version 1, aggregate code and ordered datasets. Every dataset has dataset (one-based integer), code and checks. Each check has rule (one-based contract position), active (boolean), checked and failed (nonnegative counts). Input errors have empty checks. No file paths, fingerprints, headers, examples, rule arguments or identifiers are included.
* **junit.xml** is a single testsuite named dataprep-v1. One testcase per dataset uses classname dataprep and name dataset-N. Code 1 emits failure. Codes 2 and 3 emit error when reportable. There are no skipped tests or timing fields.
* **summary.md** is also sent to the step summary and stdout. It counts failed and inactive rules separately. A fixed error annotation reports the failure category. Reports stay on the runner. No artifacts are uploaded.

## Threat model

The action loads the pinned repository's dependency-free dataprep-studio-cli 0.1.0 package from its local src directory with a version guard. Python runs with -I -S -B. No pip install, build hook, PATH lookup for dataprep, user site, workspace import or PYTHONPATH is needed. The pin supplies code integrity. The version guard alone cannot authenticate a checkout. Use the remote SHA for untrusted data and reserve local uses paths for testing trusted code.

Workflow expressions enter the adapter as JSON in an environment variable. The shell runs only a fixed command. The adapter captures CLI stdout and stderr, selects numeric and boolean fields, and generates reports from those plus fixed labels. It never forwards input strings into workflow commands, annotations, summary Markdown or runner output files. This also avoids leaking filenames through exceptions. Counts can still reveal information about small datasets. Protect logs and reports accordingly.

Use a clean, stable workspace without concurrent writers. Path checks cannot protect against a process racing the filesystem, a compromised interpreter, runner or trusted action, or an earlier malicious step. Do not run PR scripts before validation. Do not use privileged PR triggers, secrets or write permissions. Review workflow and policy changes separately and protect required checks. A contributor who can edit the workflow can bypass its own policy. Resource limits and the job timeout bound ordinary workloads but cannot guarantee completion on adversarial inputs.

## Reproduce the demonstration

From a fresh checkout at repository root on Linux, with Python 3.11 or later, run the following once per new workspace. The second invocation must return 1.

```bash
export GITHUB_WORKSPACE="$PWD"
export DATAPREP_INPUTS='{"manifest":"actions/data-quality/examples/pass.json"}'
python3 -I -S -B actions/data-quality/gate.py
cat demo-pass/summary.md
export DATAPREP_INPUTS='{"manifest":"actions/data-quality/examples/fail.json"}'
rc=0
python3 -I -S -B actions/data-quality/gate.py || rc=$?
test "$rc" = 1
cat demo-fail/junit.xml
```

The first pair passes. In the second pair the second CSV has a repeated ID and a negative amount, producing two failed rules and one failed JUnit test. For a blocking run, use fail.json in the scheduled example and run it manually in a test repository. Restore pass.json to see success.

[GitHub verification run 52988061294](https://github.com/harithasyju/data-prep/actions/runs/52988061294) exercised both synthetic outcomes. The negative step generated an exit 1 annotation. The job passed because it required the failure outcome, exit code 1 and matching JSON and XML results. This is evidence of a failed step in a successful test harness, not a failed production job.

For development, install the same Ruff and mypy versions as the verification workflow in a virtual environment. From this action directory run `ruff check .`, `ruff format --check .`, `mypy .` and `python -m unittest discover -s tests -v`. The independent CLI build and cross-language suite remain in the existing cli.yml workflow.
