# ADR 0003: Least privilege at every backend

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

The server's own access to Kubernetes and Prometheus is the ceiling on what any agent
can reach through it. A broad service account turns a read-only tool into a data leak
the first time a tool has a bug.

## Decision

- **Kubernetes:** one ClusterRole with `get` on `deployments` and `rollouts`, bound
  with a RoleBinding in each allowlisted namespace only. There is no `list`, no
  `watch`, no Secrets, and nothing cluster-wide. The service-account token is re-read
  on every call, because projected tokens rotate.
- **Prometheus:** queries are built only from values that passed the zod pattern and
  the allowlist, so no text from a model is interpolated into PromQL. Instant queries
  only.
- **Pod:** restricted Pod Security, non-root distroless image, read-only root file
  system, all capabilities dropped.

## Consequences

- A second line of defence: if a tool's allowlist check had a bug, RBAC would still
  stop a read outside the bound namespaces.
- Adding a namespace is a config entry plus a RoleBinding, two reviewed changes.
