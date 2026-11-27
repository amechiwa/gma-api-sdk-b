# GoPay API SDK

[![License: proprietary](https://img.shields.io/badge/license-proprietary-6f42c1.svg)](./LICENSE)

GoPay API SDK provides single-file client libraries for GoPay Merchant App, GoPay Customer Web, and GoBiz Web. TypeScript defines the library behavior; JavaScript and Go provide corresponding implementations.

> [!NOTE]
> **License notice**
>
> Use of this software is governed by the [LICENSE](./LICENSE). The license grants only the rights expressly authorized by Chiwa Workspace. Keep the license and the attribution notice supplied with each library file when using an authorized copy.

## Overview

The SDK groups the three product surfaces under one `GopayClient`. Each group has a dedicated entry point and separate credentials. The library keeps credentials in memory; the application is responsible for persisting credential updates and restoring them when it creates a client after restart.

```mermaid
flowchart TD
    C[GopayClient]
    C --> M["GMA()"]
    C --> W["GopayCustomer()"]
    C --> B["GobizWeb()"]
    M --> MA[GoPay Merchant App]
    W --> CW[GoPay Customer Web]
    B --> GW[GoBiz Web]
```

## Features

- GoPay Merchant App account access, business locations, QRIS payments, payment status, refunds, cancellations, and payouts.
- GoPay Customer Web wallet information, recipient lookup, e-wallet and bank transfers, and virtual-account GoPay top-ups.
- GoBiz Web account access and business activity.
- Separate credentials and session state for each product surface.
- Business-facing operation names and explicit request contracts.
- Credential update events for applications that persist session state.

Available operations depend on the account. GoPay Customer Web operations that require owner-linked access need a session for an account with that access.

## Requirements

- Node.js 18 or later for the TypeScript and JavaScript implementations.
- Go 1.18 or later for the Go implementation.
- A TypeScript toolchain to compile or run the TypeScript source.

The library files use runtime and standard-library APIs. Copy the implementation file for your language into your application and follow its usage guide for client setup, credentials, and operation results.

## Session persistence

Credentials remain in memory while the client is running. The library emits credential update events when credentials change, but it does not save them to disk. Persist the updated credentials in the application and restore them when creating the client after a restart. Each language guide documents its credential fields and events.

## Implementations

| Language | Library file | Usage guide |
| --- | --- | --- |
| TypeScript | [nodejs/typescript/gma.ts](nodejs/typescript/gma.ts) | [TypeScript guide](nodejs/typescript/README.md) |
| JavaScript | [nodejs/js/gma.js](nodejs/js/gma.js) | [JavaScript guide](nodejs/js/README.md) |
| Go | [go/gma/gma.go](go/gma/gma.go) | [Go guide](go/README.md) |

Each guide covers setup, every public operation, input and result types, session persistence, and failure handling for that language.

## Documentation

- [HTTP API contract](api/README.md) describes the wire-level request and response contracts.
- [GoPay Customer VA top-up flow](api/va-topup.md) documents the channel, recipient, settings, fee, order, and payment-instruction routes.
- The language guides describe how to use the SDK from an application.
- [LICENSE](LICENSE) defines permitted use and attribution requirements.

Use the HTTP contract when implementing or auditing a language binding. Use the language guide when integrating the SDK into an application.
