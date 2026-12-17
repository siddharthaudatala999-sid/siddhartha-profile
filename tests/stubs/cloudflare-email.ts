// Vitest alias target for `cloudflare:email` (the real module exists only in workerd).
export class EmailMessage {
  constructor(
    public from: string,
    public to: string,
    public raw: string,
  ) {}
}
