export type MailLocale = 'en' | 'ja' | 'vi';

export interface MailAttachment {
  filename: string;
  content: string | Uint8Array;
  contentType: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
  attachments?: MailAttachment[];
}

export interface Mailer {
  send(mail: MailMessage): Promise<void>;
}

export interface ActionMailInput {
  name: string;
  url: string;
}

export interface DuplicateSignUpMailInput {
  name: string;
  signInUrl: string;
  resetUrl: string;
}

export interface MailContent {
  subject: string;
  text: string;
  html: string;
}

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

interface MailCopy {
  subject: string;
  greeting: (name: string) => string;
  intro: string;
  actionLabel: string;
  ignoreNote: string;
  demoNote: string;
}

const VERIFY_COPY: Record<MailLocale, MailCopy> = {
  en: {
    subject: 'Verify your Royal Racing email',
    greeting: (name) => `Hello ${name},`,
    intro: 'Confirm your email address to start holding seats on Royal Racing.',
    actionLabel: 'Verify email',
    ignoreNote: 'If you did not create this account, you can safely ignore this message.',
    demoNote: 'DEMO: Portfolio project. No real tickets are sold.',
  },
  ja: {
    subject: '【Royal Racing】メールアドレスの確認',
    greeting: (name) => `${name} 様`,
    intro: 'Royal Racingで座席を仮予約するために、メールアドレスの確認をお願いいたします。',
    actionLabel: 'メールアドレスを確認する',
    ignoreNote: 'このメールにお心当たりがない場合は、このまま破棄してください。',
    demoNote: 'DEMO: ポートフォリオ用デモサイトです。実際のチケット販売は行っていません。',
  },
  vi: {
    subject: 'Xác minh email Royal Racing',
    greeting: (name) => `Xin chào ${name},`,
    intro: 'Hãy xác minh địa chỉ email để bắt đầu giữ ghế trên Royal Racing.',
    actionLabel: 'Xác minh email',
    ignoreNote: 'Nếu bạn không tạo tài khoản này, hãy bỏ qua thư này.',
    demoNote: 'DEMO: Bản demo portfolio. Không bán vé thật.',
  },
};

const RESET_COPY: Record<MailLocale, MailCopy> = {
  en: {
    subject: 'Reset your Royal Racing password',
    greeting: (name) => `Hello ${name},`,
    intro: 'Use the link below to choose a new password for your Royal Racing account.',
    actionLabel: 'Reset password',
    ignoreNote: 'If you did not request a password reset, you can safely ignore this message.',
    demoNote: 'DEMO: Portfolio project. No real tickets are sold.',
  },
  ja: {
    subject: '【Royal Racing】パスワード再設定のご案内',
    greeting: (name) => `${name} 様`,
    intro: '下記のリンクから、Royal Racingの新しいパスワードを設定してください。',
    actionLabel: 'パスワードを再設定する',
    ignoreNote: 'このメールにお心当たりがない場合は、このまま破棄してください。',
    demoNote: 'DEMO: ポートフォリオ用デモサイトです。実際のチケット販売は行っていません。',
  },
  vi: {
    subject: 'Đặt lại mật khẩu Royal Racing',
    greeting: (name) => `Xin chào ${name},`,
    intro: 'Dùng liên kết dưới đây để đặt mật khẩu mới cho tài khoản Royal Racing của bạn.',
    actionLabel: 'Đặt lại mật khẩu',
    ignoreNote: 'Nếu bạn không yêu cầu đặt lại mật khẩu, hãy bỏ qua thư này.',
    demoNote: 'DEMO: Bản demo portfolio. Không bán vé thật.',
  },
};

function renderActionMail(
  locale: MailLocale,
  copy: MailCopy,
  input: ActionMailInput,
): MailContent {
  const safeName = escapeHtml(input.name);
  const safeUrl = escapeHtml(input.url);
  const greetingText = copy.greeting(input.name);
  const greetingHtml = copy.greeting(safeName);

  const text = [
    greetingText,
    '',
    copy.intro,
    `${copy.actionLabel}: ${input.url}`,
    '',
    copy.ignoreNote,
    '',
    copy.demoNote,
  ].join('\n');

  const html = [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<body style="font-family:sans-serif;color:#0D3323;background:#FAFAF7;padding:24px;">',
    '<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D8DED8;padding:24px;">',
    `<p style="margin:0 0 12px;font-weight:700;">DEMO · Royal Racing</p>`,
    `<p style="margin:0 0 12px;">${greetingHtml}</p>`,
    `<p style="margin:0 0 16px;">${escapeHtml(copy.intro)}</p>`,
    `<p style="margin:0 0 16px;"><a href="${safeUrl}" style="display:inline-block;padding:10px 18px;background:#14553A;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(copy.actionLabel)}</a></p>`,
    `<p style="margin:0 0 12px;font-size:13px;color:#3F5249;word-break:break-all;">${safeUrl}</p>`,
    `<p style="margin:0 0 16px;font-size:13px;color:#3F5249;">${escapeHtml(copy.ignoreNote)}</p>`,
    `<p style="margin:0;padding-top:12px;border-top:1px solid #D8DED8;font-size:12px;color:#3F5249;">${escapeHtml(copy.demoNote)}</p>`,
    '</div>',
    '</body>',
    '</html>',
  ].join('');

  return { subject: copy.subject, text, html };
}

export function verifyMail(locale: MailLocale, input: ActionMailInput): MailContent {
  return renderActionMail(locale, VERIFY_COPY[locale], input);
}

export function resetMail(locale: MailLocale, input: ActionMailInput): MailContent {
  return renderActionMail(locale, RESET_COPY[locale], input);
}

interface DuplicateCopy {
  subject: string;
  greeting: (name: string) => string;
  intro: string;
  signInLabel: string;
  resetLabel: string;
  ignoreNote: string;
  demoNote: string;
}

const DUPLICATE_SIGNUP_COPY: Record<MailLocale, DuplicateCopy> = {
  en: {
    subject: 'Sign-up attempt for your Royal Racing email',
    greeting: (name) => `Hello ${name},`,
    intro: 'Someone tried to create a Royal Racing account using this email address. You already have an account.',
    signInLabel: 'Sign in',
    resetLabel: 'Reset password',
    ignoreNote: 'If this was not you, no action is needed and your account remains unchanged.',
    demoNote: 'DEMO: Portfolio project. No real tickets are sold.',
  },
  ja: {
    subject: '【Royal Racing】ご登録メールアドレスでの新規登録の試行',
    greeting: (name) => `${name} 様`,
    intro: 'このメールアドレスを使ってRoyal Racingで新規登録の操作がありました。すでにアカウントが登録されています。',
    signInLabel: 'ログイン',
    resetLabel: 'パスワードを再設定する',
    ignoreNote: 'お心当たりがない場合、対応は不要です。アカウントは変更されていません。',
    demoNote: 'DEMO: ポートフォリオ用デモサイトです。実際のチケット販売は行っていません。',
  },
  vi: {
    subject: 'Có lượt đăng ký bằng email Royal Racing của bạn',
    greeting: (name) => `Xin chào ${name},`,
    intro: 'Có người vừa thử tạo tài khoản Royal Racing bằng địa chỉ email này. Bạn đã có tài khoản trước đó.',
    signInLabel: 'Đăng nhập',
    resetLabel: 'Đặt lại mật khẩu',
    ignoreNote: 'Nếu không phải bạn thao tác, bạn có thể bỏ qua thư này. Tài khoản của bạn không bị thay đổi.',
    demoNote: 'DEMO: Bản demo portfolio. Không bán vé thật.',
  },
};

export function stripHeaderBreaks(value: string): string {
  return value.replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim();
}

function stripControlChars(value: string): string {
  return stripHeaderBreaks(value);
}

export function duplicateSignUpMail(
  locale: MailLocale,
  input: DuplicateSignUpMailInput,
): MailContent {
  const copy = DUPLICATE_SIGNUP_COPY[locale];
  const cleanName = stripControlChars(input.name);
  const safeName = escapeHtml(cleanName);
  const safeSignInUrl = escapeHtml(input.signInUrl);
  const safeResetUrl = escapeHtml(input.resetUrl);
  const text = [
    copy.greeting(cleanName),
    '',
    copy.intro,
    `${copy.signInLabel}: ${input.signInUrl}`,
    `${copy.resetLabel}: ${input.resetUrl}`,
    '',
    copy.ignoreNote,
    '',
    copy.demoNote,
  ].join('\n');
  const html = [
    '<!doctype html>',
    `<html lang="${locale}">`,
    '<body style="font-family:sans-serif;color:#0D3323;background:#FAFAF7;padding:24px;">',
    '<div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #D8DED8;padding:24px;">',
    '<p style="margin:0 0 12px;font-weight:700;">DEMO · Royal Racing</p>',
    `<p style="margin:0 0 12px;">${copy.greeting(safeName)}</p>`,
    `<p style="margin:0 0 16px;">${escapeHtml(copy.intro)}</p>`,
    `<p style="margin:0 0 12px;"><a href="${safeSignInUrl}" style="display:inline-block;padding:10px 18px;background:#14553A;color:#FFFFFF;text-decoration:none;border-radius:4px;">${escapeHtml(copy.signInLabel)}</a></p>`,
    `<p style="margin:0 0 16px;"><a href="${safeResetUrl}" style="color:#14553A;">${escapeHtml(copy.resetLabel)}</a></p>`,
    `<p style="margin:0 0 16px;font-size:13px;color:#3F5249;">${escapeHtml(copy.ignoreNote)}</p>`,
    `<p style="margin:0;padding-top:12px;border-top:1px solid #D8DED8;font-size:12px;color:#3F5249;">${escapeHtml(copy.demoNote)}</p>`,
    '</div>',
    '</body>',
    '</html>',
  ].join('');
  return { subject: stripControlChars(copy.subject), text, html };
}
