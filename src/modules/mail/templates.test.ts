import { describe, expect, it } from 'vitest';
import { resetMail, verifyMail } from './templates';

const url = 'https://royal-racing.example/verify?token=abc&next=%2Fja';

describe('mail template escaping', () => {
  it('tên có thẻ HTML được thoát trong thư', () => {
    const mail = verifyMail('vi', { name: '<img src=x onerror=alert(1)>', url });
    expect(mail.html).not.toContain('<img');
    expect(mail.html).toContain('&lt;img src=x onerror=alert(1)&gt;');

    const reset = resetMail('en', { name: 'A & "B" <script>\'x\'', url });
    expect(reset.html).not.toContain('<script>');
    expect(reset.html).toContain('A &amp; &quot;B&quot; &lt;script&gt;&#39;x&#39;');
  });

  it('thoát ký tự đặc biệt trong URL của HTML', () => {
    const mail = verifyMail('en', { name: 'Alex', url: 'https://example.com/?a=1&b="2"' });
    expect(mail.html).toContain('https://example.com/?a=1&amp;b=&quot;2&quot;');
    expect(mail.text).toContain('https://example.com/?a=1&b="2"');
  });
});

describe('mail template locales', () => {
  it.each(['en', 'ja', 'vi'] as const)('verifyMail hỗ trợ ngôn ngữ %s và có nhãn DEMO', (locale) => {
    const mail = verifyMail(locale, { name: 'Taro', url });
    expect(mail.subject.length).toBeGreaterThan(0);
    expect(mail.text).toContain(url);
    expect(mail.text).toContain('DEMO');
    expect(mail.html).toContain('DEMO');
    expect(mail.html).toContain('Taro');
  });

  it.each(['en', 'ja', 'vi'] as const)('resetMail hỗ trợ ngôn ngữ %s và có nhãn DEMO', (locale) => {
    const mail = resetMail(locale, { name: 'Taro', url });
    expect(mail.subject.length).toBeGreaterThan(0);
    expect(mail.text).toContain(url);
    expect(mail.text).toContain('DEMO');
    expect(mail.html).toContain('DEMO');
  });

  it('dùng tiếng Nhật tự nhiên (です・ます) cho ja', () => {
    const v = verifyMail('ja', { name: '太郎', url });
    const r = resetMail('ja', { name: '太郎', url });
    expect(v.text).toMatch(/ください|ます/);
    expect(r.text).toMatch(/ください|ます/);
  });
});
