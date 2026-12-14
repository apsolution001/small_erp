/**
 * The parts of the `zeptomail` SDK (8.1.0) this app uses, typed here. The SDK's own .d.ts files
 * import each other without file extensions ("./sendmail/sendMail"), which `NodeNext` module
 * resolution refuses, so its types arrive unresolved. The runtime code is fine; this file
 * re-exports it under the shapes the SDK documents and its JavaScript implements.
 */
import * as sdk from 'zeptomail';

interface SdkAddress {
  address: string;
  name: string;
}

/** The body of `SendMailClient.sendMail` (ZeptoMail `POST v1.1/email`). */
export interface ZeptoMailSendOptions {
  from: SdkAddress;
  to: { email_address: SdkAddress }[];
  reply_to?: SdkAddress[];
  subject: string;
  htmlbody?: string;
  textbody?: string;
  attachments?: { name: string; mime_type?: string; content?: string }[];
}

/** The one SDK call the sender uses; tests pass a fake. */
export interface ZeptoMailClient {
  sendMail(options: ZeptoMailSendOptions): Promise<unknown>;
}

interface SendMailClientInstance extends ZeptoMailClient {
  /** The full request URL for `path` (e.g. `v1.1/email`). */
  getUrl(path: string): string;
  getHeader(): Record<string, string>;
}

interface ZeptoMailSdk {
  SendMailClient: new (params: { url: string; token: string }) => SendMailClientInstance;
  /** A non-2xx answer: `statusCode` and ZeptoMail's parsed body in `data`. */
  ApiError: new (
    message: string,
    statusCode: number,
    data: unknown,
  ) => Error & {
    statusCode: number;
    data: unknown;
  };
  TimeoutError: new (message: string) => Error;
  NetworkError: new (message: string, cause: unknown) => Error;
  /** Missing token, URL, to, from or subject; thrown before any request. */
  ValidationError: new (message: string) => Error;
}

const typed = sdk as unknown as ZeptoMailSdk;

export const { SendMailClient, ApiError, TimeoutError, NetworkError, ValidationError } = typed;
