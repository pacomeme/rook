"""PR selection must never narrow the merge queue or hide a failed job."""

import unittest

from checks import check_results, docs_only, plan


class CheckTests(unittest.TestCase):
    def test_docs_only_excludes_release_inputs_and_renamed_code(self):
        self.assertTrue(docs_only(["site/AGENTS.md", "web/AGENTS.md"]))
        for paths in (
            [],
            ["release/notes/0.1.0.md"],
            [".github/policy.md"],
            ["README.md", "game.blood"],
            ["new.md", "old.c"],
            ["docs/unknown"],
        ):
            with self.subTest(paths=paths):
                self.assertFalse(docs_only(paths))
        self.assertEqual(plan("pull_request", ""), "code")

    def test_only_pull_requests_can_skip_platforms(self):
        docs = dict(
            plan="success",
            web="skipped",
            linux="skipped",
            linux_source="skipped",
            windows="skipped",
            macos="skipped",
        )
        code = dict(docs, web="success", linux="success", windows="success")
        check_results("pull_request", "docs", docs)
        check_results("pull_request", "code", code)
        source = dict(code, linux="skipped", linux_source="success")
        check_results("pull_request", "code", source, linux_job="linux_source")
        for wrong in (
            code,
            docs,
            dict(source, linux="success"),
            dict(source, linux_source="failure"),
        ):
            with self.subTest(wrong=wrong), self.assertRaises(SystemExit):
                check_results("pull_request", "code", wrong, linux_job="linux_source")
        with self.assertRaises(SystemExit):
            check_results("pull_request", "code", code, linux_job="")
        for event in ("push", "merge_group", "workflow_dispatch"):
            self.assertEqual(plan(event, ""), "full")
            check_results(event, "full", dict(code, macos="success"))
            for mode in ("docs", "code", "full", ""):
                with self.assertRaises(SystemExit):
                    check_results(event, mode, code)
        for job in code:
            for status in ("failure", "cancelled", None):
                with (
                    self.subTest(job=job, status=status),
                    self.assertRaises(SystemExit),
                ):
                    check_results("pull_request", "code", {**code, job: status})
        with self.assertRaises(SystemExit):
            check_results("pull_request", "code", docs)

    def test_only_full_pushes_can_reuse_all_verified_platforms(self):
        reused = dict(
            plan="success",
            web="skipped",
            linux="skipped",
            linux_source="skipped",
            windows="skipped",
            macos="skipped",
        )
        check_results("push", "full", reused, reused=True)
        for event, mode in (
            ("pull_request", "docs"),
            ("pull_request", "code"),
            ("merge_group", "full"),
            ("workflow_dispatch", "full"),
        ):
            with self.subTest(event=event, mode=mode), self.assertRaises(SystemExit):
                check_results(event, mode, reused, reused=True)
        with self.assertRaises(SystemExit):
            check_results("push", "full", reused)
        with self.assertRaises(SystemExit):
            check_results("push", "full", dict(reused, web="failure"), reused=True)
