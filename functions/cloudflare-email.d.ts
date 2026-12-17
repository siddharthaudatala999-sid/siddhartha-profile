// Ambient types for the Workers-only module (we deliberately avoid the @cloudflare/workers-types dependency).
declare module 'cloudflare:email' {
  export class EmailMessage {
    constructor(from: string, to: string, raw: string);
  }
}
