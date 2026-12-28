import { describe, expect, it } from 'vitest';
import { resolveGradeTagView } from './grade-tag';

describe('resolveGradeTagView', () => {
  it('resolves international grades and jump prefixes', () => {
    expect(resolveGradeTagView({ grade: 'G1', obstacle: false })).toEqual({
      kind: 'international',
      grade: 'G1',
      obstacle: false,
    });
    expect(resolveGradeTagView({ grade: 'G2', obstacle: true })).toEqual({
      kind: 'international',
      grade: 'G2',
      obstacle: true,
    });
    expect(resolveGradeTagView({ grade: 'L', obstacle: true })).toEqual({
      kind: 'international',
      grade: 'L',
      obstacle: false,
    });
  });

  it('shows local grade when international grade is null', () => {
    expect(resolveGradeTagView({ grade: null, localGrade: 'BG1' })).toEqual({
      kind: 'local',
      label: 'BG1',
    });
    expect(resolveGradeTagView({ grade: null, localGrade: '  重賞I  ' })).toEqual({
      kind: 'local',
      label: '重賞I',
    });
  });

  it('returns null when both international and local grades are empty', () => {
    expect(resolveGradeTagView({ grade: null })).toBeNull();
    expect(resolveGradeTagView({ grade: null, localGrade: null })).toBeNull();
    expect(resolveGradeTagView({ grade: null, localGrade: '   ' })).toBeNull();
  });
});
