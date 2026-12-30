import fs from 'node:fs';
import path from 'node:path';
import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import enAdmin from '../../../messages/en/admin.json';
import jaAdmin from '../../../messages/ja/admin.json';
import viAdmin from '../../../messages/vi/admin.json';
import { getSupportedTimezones } from '@/lib/timezones';
import { Field } from '@/ui/field';

const ROOT = path.resolve(import.meta.dirname, '../../..');

describe('admin copy clarity, timezone options, version removal, and Edit labels', () => {
  it('replaces Slug and IANA timezone jargon with plain copy and path examples across en/ja/vi', () => {
    expect(viAdmin.admin.content.fields.slug).toBe('Địa chỉ trang');
    expect(enAdmin.admin.content.fields.slug).not.toMatch(/\bslug\b/i);
    expect(jaAdmin.admin.content.fields.slug).not.toContain('スラッグ');

    expect(viAdmin.admin.content.fields.timezone).toBe('Múi giờ');
    expect(enAdmin.admin.content.fields.timezone).not.toMatch(/IANA/i);
    expect(jaAdmin.admin.content.fields.timezone).not.toMatch(/IANA/i);

    for (const [loc, admin] of [['en', enAdmin.admin], ['ja', jaAdmin.admin], ['vi', viAdmin.admin]] as const) {
      const hints = admin.content.hints as Record<string, string>;
      expect(hints.slugVenue, `${loc} slugVenue`).toContain('/venues/');
      expect(hints.slugHorse, `${loc} slugHorse`).toContain('/horses/');
      expect(hints.slugJockey, `${loc} slugJockey`).toContain('/jockeys/');
      const editAria = (admin.content as Record<string, unknown>).editItemAria;
      expect(typeof editAria, `${loc} editItemAria`).toBe('string');
      expect(String(editAria)).toContain('{name}');
      expect(String(editAria).startsWith(admin.content.editLink), `${loc} WCAG 2.5.3 label in name`).toBe(true);
    }
  });

  it('returns deterministic timezone options including racing zones', () => {
    const zones = getSupportedTimezones();
    expect(zones.length).toBeGreaterThan(10);
    expect(zones).toContain('Asia/Tokyo');
    expect(zones).toContain('America/Kentucky/Louisville');
    expect(zones).toContain('America/New_York');
    expect(zones).toContain('UTC');
    expect(new Set(zones).size).toBe(zones.length);
  });

  it('removes visible version labels from admin edit forms and uses datasetLabel on import', () => {
    const filesWithoutVersion = [
      'src/ui/admin/content/venue-form.tsx',
      'src/ui/admin/content/venue-event-form.tsx',
      'src/ui/admin/content/horse-form.tsx',
      'src/ui/admin/content/jockey-form.tsx',
      'src/ui/admin/settings-form.tsx',
      'src/ui/admin/race-day-status-panel.tsx',
    ];
    for (const rel of filesWithoutVersion) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(src, `${rel} should not render versionLabel`).not.toMatch(/versionLabel|statusVersionLabel/);
      expect(src, `${rel} must keep hidden version input`).toMatch(/name="version"|name="from"/);
    }
    const wf = fs.readFileSync(path.join(ROOT, 'src/ui/admin/imports/import-workflow.tsx'), 'utf8');
    expect(wf).toContain('datasetLabel');
    expect(wf).not.toMatch(/type:\s*datasetType\b/);
    const guide = fs.readFileSync(path.join(ROOT, 'src/ui/admin/imports/import-column-guide.tsx'), 'utf8');
    expect(guide).toContain('CollapsiblePanel');
  });
});

function flattenStrings(obj: unknown, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof obj === 'string') return { [prefix]: obj };
  if (typeof obj === 'object' && obj !== null && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      Object.assign(out, flattenStrings(v, prefix ? `${prefix}.${k}` : k));
    }
  }
  return out;
}

describe('p5g stale wording, British spelling, checkbox quotes, plain hash, and text tokens', () => {
  it('requires reloading and re-entering in staleBody and agrees with staleNotice across en/ja/vi', () => {
    expect(enAdmin.admin.shared.staleBody).not.toMatch(/reload if needed/i);
    expect(enAdmin.admin.shared.staleBody).toMatch(/must reload/i);
    expect(enAdmin.admin.shared.staleBody).toMatch(/enter your changes again/i);
    expect(enAdmin.admin.content.staleBody).not.toMatch(/reload if needed/i);
    expect(enAdmin.admin.content.staleBody).toMatch(/must reload/i);
    expect(enAdmin.admin.content.errors.STALE).toMatch(/Reload/i);

    expect(jaAdmin.admin.shared.staleBody).not.toContain('必要に応じて再読み込み');
    expect(jaAdmin.admin.shared.staleBody).toContain('再読み込み');
    expect(jaAdmin.admin.shared.staleBody).toContain('入力し直して');
    expect(jaAdmin.admin.content.staleBody).not.toContain('必要に応じて再読み込み');
    expect(jaAdmin.admin.content.errors.STALE).toContain('再読み込み');

    expect(viAdmin.admin.shared.staleBody).not.toContain('tải lại nếu cần');
    expect(viAdmin.admin.shared.staleBody).toContain('tải lại trang');
    expect(viAdmin.admin.shared.staleBody).toContain('nhập lại');
    expect(viAdmin.admin.content.staleBody).not.toContain('tải lại nếu cần');
    expect(viAdmin.admin.content.errors.STALE).toContain('tải lại trang');
  });

  it('uses consistent British spelling across messages/en/admin.json', () => {
    const enFlat = flattenStrings(enAdmin.admin);
    const bannedUs: RegExp[] = [
      /\bsummarizes\b/i,
      /\bFinalizes\b/,
      /\bafterward\b/i,
      /\bOrganizer\b/,
      /\bcolors?\b/i,
      /\bmeters?\b/i,
      /\bcatalog\b/i,
      /U\.S\. racing operators/,
    ];
    for (const [key, value] of Object.entries(enFlat)) {
      for (const re of bannedUs) {
        expect(value, `en.${key} matched US spelling ${re}`).not.toMatch(re);
      }
    }
  });
});

describe('p5g copy quotes, hash wording, unused keys, and text tokens', () => {
  it('quotes real checkbox labels, uses plain words for hash, removes unused FORMAT key, and aligns JA/VI word pairs', () => {
    for (const [loc, admin] of [['en', enAdmin.admin], ['ja', jaAdmin.admin], ['vi', viAdmin.admin]] as const) {
      const imp = admin.import;
      const quotedRetire = loc === 'ja' ? `「${imp.retireMissingLabel}」` : `"${imp.retireMissingLabel}"`;
      const step1Word = loc === 'ja' ? '手順1' : loc === 'vi' ? 'Bước 1' : 'Step 1';
      expect(imp.missingBlockedBody, `${loc} missingBlockedBody`).toContain(quotedRetire);
      expect(imp.missingBlockedBody, `${loc} missingBlockedBody step`).toContain(step1Word);
      expect(imp.errors.MISSING_ROWS, `${loc} MISSING_ROWS`).toContain(quotedRetire);
      expect(imp.errors.MISSING_ROWS, `${loc} MISSING_ROWS step`).toContain(step1Word);
      expect(imp.hashLabel, `${loc} hashLabel`).not.toMatch(/hash|ハッシュ|băm/i);
      expect(imp.errors.HASH_MISMATCH, `${loc} HASH_MISMATCH`).not.toMatch(/hash|ハッシュ|băm/i);
      expect(Object.hasOwn(admin.raceDayDetail.errors, 'FORMAT'), `${loc} unused FORMAT`).toBe(false);
    }
    expect(viAdmin.admin.import.adminConflictsIntro).toContain(`"${viAdmin.admin.import.overwriteAdminLabel}"`);
    expect(jaAdmin.admin.cancelRaceDay.confirmUpdatedButton).not.toContain('件数');
    expect(jaAdmin.admin.audit.table.target).toBe('対象');
    expect(jaAdmin.admin.import.viewAuditLink).toContain('操作履歴');
    expect(jaAdmin.admin.recovery.noteLabel).toBe('内部メモ');
    expect(viAdmin.admin.audit.table.target).toBe('Đối tượng');
    expect(viAdmin.admin.audit.fields.retired).not.toContain('thu hồi');
    expect(viAdmin.admin.audit.fields.retiredKeys).not.toContain('thu hồi');
    expect(viAdmin.admin.audit.fields.retireMissing).not.toContain('Thu hồi');
    expect(viAdmin.admin.users.confirmPromoteAdmin).not.toContain('cài đặt bán');
    expect(viAdmin.admin.import.metaDescription).not.toMatch(/\bfile CSV\b/i);
  });

  it('replaces bare text-[0.9rem] with text-sm in owned UI files and Field', () => {
    const ownedFiles = [
      'src/ui/admin/admin-pagination.tsx',
      'src/ui/admin/admin-proper-name.tsx',
      'src/ui/field.tsx',
      'src/ui/admin/audit-list.tsx',
      'src/ui/admin/content/stale-conflict-box.tsx',
      'src/ui/gate/gate-shift-picker.tsx',
      'src/ui/admin/imports/import-column-guide.tsx',
      'src/ui/admin/imports/import-error-list.tsx',
      'src/ui/admin/imports/import-preview-panel.tsx',
      'src/ui/admin/imports/import-workflow.tsx',
    ];
    for (const rel of ownedFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(src, `${rel} uses text-[0.9rem]`).not.toContain('text-[0.9rem]');
    }
    const FieldCmp = Field as ComponentType<
      Omit<ComponentProps<typeof Field>, 'children'> & { children?: ReactNode }
    >;
    const fieldHtml = renderToStaticMarkup(
      createElement(
        FieldCmp,
        { id: 'sample', label: 'Sample', hint: 'Hint text', error: 'Error text' },
        createElement('input', { id: 'sample', name: 'sample' }),
      ),
    );
    expect(fieldHtml).toMatch(/id="sample-hint"[^>]*class="[^"]*text-sm\b/);
    expect(fieldHtml).toMatch(/id="sample-error"[^>]*class="[^"]*text-sm\b/);
  });
});
