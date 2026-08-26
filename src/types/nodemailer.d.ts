/**
 * `nodemailer` 최소 타입 선언 — `StockInvest/src/types/nodemailer.d.ts` 이식.
 *
 * nodemailer 9.0.5는 자체 타입을 배포하지 않는다. 이 프로젝트가 쓰는 API는
 * `createTransport` + `sendMail` 둘뿐이라 필요한 표면만 선언한다.
 *
 * StockInvest 원본과 달리 `to`가 **사용자 지정 수신자**를 받는 필드다(task-009 "수신자는
 * env로만 고정" 불변식 제거) — 그래도 `cc`/`bcc`는 여전히 선언하지 않는다: 이 앱이 메일을
 * 보내는 경로(`sendShareMail`)는 항상 단일 수신자 하나뿐이고, 수신자를 늘릴 수 있는 필드는
 * 헤더 인젝션 방어(`isSafeHeaderAddress` 단일 검증 지점)를 우회하는 도구가 될 수 있다.
 */
declare module 'nodemailer' {
  export interface MailOptions {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
  }

  export interface SentMessageInfo {
    messageId?: string;
    accepted?: string[];
    rejected?: string[];
    response?: string;
  }

  export interface Transporter {
    sendMail(mail: MailOptions): Promise<SentMessageInfo>;
    close(): void;
  }

  export interface TransportOptions {
    host: string;
    port: number;
    secure: boolean;
    auth: { user: string; pass: string };
    connectionTimeout?: number;
    greetingTimeout?: number;
    socketTimeout?: number;
  }

  export function createTransport(options: TransportOptions): Transporter;

  const nodemailer: { createTransport: typeof createTransport };
  export default nodemailer;
}
