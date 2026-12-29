import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import enAdmin from '../../../messages/en/admin.json';
import jaAdmin from '../../../messages/ja/admin.json';
import viAdmin from '../../../messages/vi/admin.json';
import { getSupportedTimezones } from '@/lib/timezones';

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
