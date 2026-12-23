# Meet Relavium

Type `relavium` in your terminal. From [Home](home.md), start a conversation, give an agent a specific job, or run a repeatable workflow from a YAML file. The engine runs on your machine. You can try the first workflow without an account or API key.

## What would you like to do?

- [Run your first workflow](first-run.md) — Try the built-in example from Home without a model or API key.
- [Start a chat](../chat/chat.md) — Connect a provider and write a release note from two verifiable facts.
- [Build an agent](../agents/build-an-agent.md) — Give a reusable editor a role, then test it with a recorded response.
- [Pause for approval](../workflows/approvals.md) — Put a human decision in the middle of a run and resume from Home.

## Before you start

This guide covers the development CLI on 2026-12-19. Check your [installed version](installation.md). If a feature is missing, use the [source build](source.md) to try it.

The [website playground](../../../../site/index.html#playground) uses scripted replies. Downloading its YAML gives you an example to adapt. Running a real version requires suitable models and tools. Desktop, VS Code and Phase 2 cloud or managed execution are outside these CLI builds.

## How the pieces fit

A **model** generates a response. A **provider** handles the model request. An **agent** combines a model, instructions and a set of allowed tools. A **session** keeps a conversation with that agent. A **workflow** connects steps such as transforming data, asking an agent or waiting for a decision. A **run** is one execution with its own inputs, history and ID.

For a one-off question, use a session. When the same question recurs with different data, define inputs and an expected result in a workflow. For a fixed calculation, a transform alone can be enough.

## Before using real data

A remote provider can receive instructions, messages and tool results. History is stored locally without database encryption. Start with public sample data and read [Privacy and storage](../reference/privacy.md) before working in a private project. See the [project glossary](../../../glossary.md) for technical terms.
