# Release checklist

1. `main` CI green (verify, postgres incl. backup drill, e2e) and CodeQL without new alerts.
2. `npm audit --omit=dev` clean at high severity; review Dependabot PRs.
3. CHANGELOG updated; version bumped in package.json files.
4. Run `TEST_DATABASE_URL=<staging> npm run bench`; compare with docs/planning/capacity.md.
5. Back up production (docs/operations/backup-restore.md); run the backup drill against staging.
6. Tag `vX.Y.Z` and push the tag: the release workflow builds, tests, packages the tarball with SHA256SUMS, pushes `ghcr.io/<owner>/family-heritage:vX.Y.Z` and creates the GitHub release.
7. Deploy the image; migrations apply on start. Check `/healthz`, log in, open a clan, the memorial calendar and a media file.
8. Confirm the jobs are scheduled: `jobs.js reminders` (daily), `jobs.js mail` (every minute) with SMTP_URL/MAIL_FROM.
9. Rollback plan: previous image tag; restore the pre-release backup if a migration ran.
