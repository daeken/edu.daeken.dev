# edu.daeken.dev
Interactive explainers at [edu.daeken.dev](https://edu.daeken.dev/):

- [Inside Keccak-256](https://edu.daeken.dev/keccak256.html) traces a message from block chaining through sponge construction to the real digest.
- [Rediscovering Keccak-256](https://edu.daeken.dev/rediscovering-keccak256.html) starts with the fingerprint problem and builds up the design with experiments and pseudocode.

The site uses plain HTML, CSS, and JavaScript modules, with no build step. To preview locally, serve the repo over HTTP (modules won't load from `file://`):

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000/>. Run the Keccak engine tests with `node --test` (Node.js 20+). The tracing engine is an educational implementation, not a production cryptography library.
