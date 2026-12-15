<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/logo-680x240.png">
    <img src="public/brand/logo-680x240-dark.png" alt="Karui" width="340">
  </picture>
</p>

# Karui web client

The browser app of [Karui](https://karui.eu), a private AI chat. The whole privacy
promise is kept here, in the browser: chats and projects are encrypted before they
leave the device, the server stores only ciphertext, and requests to the model are
sealed for an attested enclave, so the server that relays them cannot read them.

## Security

Found a way to read someone's data or break the encryption? Email **admin@karui.eu**
and don't open a public issue. If you have a working exploit, leave its details out
of the first message and we'll reply with a safe channel. Steps to reproduce, what
you achieved and the commit help. You'll get a confirmation within 3 business days,
an assessment and a fix plan within 14 days, and a reply once the fix is deployed.
There is no bug bounty; we'll credit you in the fix if you like.

In scope: the encryption path (`lib/account/crypto.ts`, `lib/account/session.ts`,
`lib/account/recovery.ts`), sealed inference and its attestation checks
(`lib/chat/inference.ts`, `lib/enclave/phalaClient.ts`), anything that sends
plaintext anywhere other than an attested enclave, anything that lets someone read
or change another user's data, and the Karui API, whose code is not public. Out of
scope: the providers' own enclaves (Phala, Tinfoil, Privatemode), attacks that need
the user's device, scanner output without a confirmed impact, a missing header
without an abuse scenario, and volumetric DoS.

## Contributing

We don't accept pull requests. Bugs and ideas are welcome as an
[issue](https://github.com/karuieu/WebClient/issues) or at admin@karui.eu.

## License

[GPL-3.0](LICENSE).
