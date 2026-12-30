## What and why

## Checklist
- [ ] Tests added or updated (behaviour, not just coverage); `npm test` passes
- [ ] Authorization is enforced server-side for any new endpoint, and denied cases are tested
- [ ] No private data can reach shared queries, exports, audit entries or notifications
- [ ] Invariants doc (docs/domain/invariants.md) and API doc updated if behaviour changed
- [ ] New migration instead of editing an applied one
