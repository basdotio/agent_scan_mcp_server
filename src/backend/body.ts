/** Read a response body, giving up once it exceeds a size limit. */

export class BodyTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`response body over ${maxBytes} bytes`);
    this.name = "BodyTooLargeError";
  }
}

export async function readBody(res: Response, maxBytes: number): Promise<string> {
  if (res.body === null) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLargeError(maxBytes);
    }
    text += decoder.decode(value, { stream: true });
  }
}
