# Provider and model management architecture

```mermaid
flowchart LR
    Sources["Provider evidence and drift proposals"] --> Publish["Reviewed catalog publication"]
    Publish --> Verify["Host fetch and verified install"]
    Seed["Signed seed or offline import"] --> Verify
    Verify --> Local["Accepted catalog generation"]
    Operator["Operator definitions and route grants"] --> Resolver["Provider and model resolution"]
    Local --> Resolver
    Resolver --> UI["Home, chat and shell"]
    Resolver --> View["Immutable execution view"]
    View --> Core["AgentSession and WorkflowEngine"]
    Keychain["OS keychain"] --> Host["Host egress authorization"]
    Core --> Host
    Host --> Adapters["Relavium LLM protocol adapters"]
    Adapters --> Providers["Approved provider endpoints"]
    Core --> History["Run and session history"]
```

> Proposed for [MVP-9](../roadmap/phases/mvp-9.md).

The public catalog delivers model and provider data to the local host. It also
provides the signed seed and offline import route. Publication, cryptographic
trust and recovery are described in the [signed model catalog contract](../reference/shared-core/signed-model-catalog.md).
Network exchange with the catalog is independent of LLM requests. The host
decides when to check, preserves the last verified view and exposes local
status even when the distribution origin is offline.

The resolver combines the public generation, operator definitions and approved
account observations. The installer and credential manager own their own
transactions. The resolver constructs one authoritative execution view and
the UI projects the same evidence. The [provider and model resolution contract](../reference/shared-core/provider-and-model-resolution.md)
owns identity, evidence precedence, credential binding and protected admission.

The [shared engine](shared-core-engine.md) stays platform-pure. It receives the
qualified model reference, its execution view and host ports. Vendor SDK types
stay inside the [LLM adapter boundary](multi-llm-providers.md). The host resolves
approved credentials at egress and uses the existing outbound policy for
custom destinations. Provider calls travel directly to the approved provider.
The [protocol profiles](../reference/shared-core/provider-protocol-profiles.md)
own wire mappings, discovery, capability checks and failure normalization.
Workflow and session history retain the [effective cost basis](../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission).

The [CLI experience](../reference/cli/provider-and-model-management.md) uses
the same operations for first run, provider management, model selection and
recovery. Model eligibility, freshness and price explanations come from the
execution view. The popup layer owns focus, cancellation and terminal
presentation. Its state confers no independent execution authority.

[ADR-0186](../decisions/0186-provider-identities-resolve-to-approved-routes.md),
[ADR-0187](../decisions/0187-model-catalog-is-independently-published-and-verified.md)
and [ADR-0188](../decisions/0188-model-spend-uses-the-approved-route-and-records-its-basis.md)
record the proposed boundaries. Desktop and VS Code adopt the shared contracts
in their own product phases. **Product Phase 2** owns
[managed inference](managed-inference.md) and cloud customers' actual metering.
