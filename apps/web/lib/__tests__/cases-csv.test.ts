import { describe, it, expect } from 'vitest';
import { buildCasesCsv, maskCaseRowsForExport, type CaseCsvRow } from '../cases-csv';

function row(overrides: Partial<CaseCsvRow> = {}): CaseCsvRow {
  return {
    id: 'c1',
    case_date: '2026-12-01',
    patient_mrn: 'MRN-48213',
    status: 'approved',
    case_templates: { name: 'Laparoscopic cholecystectomy', specialty: 'General Surgery' },
    ...overrides,
  };
}

describe('buildCasesCsv', () => {
  it('writes the header row and one line per case', () => {
    const csv = buildCasesCsv([row(), row({ id: 'c2' })]);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('Case Date,Template,Specialty,Status,MRN');
    expect(lines[1]).toBe('2026-12-01,Laparoscopic cholecystectomy,General Surgery,approved,***-**-8213');
  });

  it('doubles an embedded quote instead of emitting a broken cell', () => {
    // Regression: the button wrapped every value in quotes without escaping
    // the inner quote, so `say "hi"` became "say "hi"" — a malformed row.
    const csv = buildCasesCsv([row({ case_templates: { name: 'Repair of "bucket-handle" tear', specialty: 'Orthopaedics' } })]);
    expect(csv.split('\n')[1]).toBe(
      '2026-12-01,"Repair of ""bucket-handle"" tear",Orthopaedics,approved,***-**-8213',
    );
  });

  it('neutralises a formula in a tenant-supplied template name', () => {
    const csv = buildCasesCsv([row({ case_templates: { name: '=HYPERLINK("https://evil","x")', specialty: 'General Surgery' } })]);
    expect(csv.split('\n')[1]).toContain(`"'=HYPERLINK(""https://evil"",""x"")"`);
  });

  it('flattens the embedded template when PostgREST returns an array', () => {
    const csv = buildCasesCsv([
      row({ case_templates: [{ name: 'Central line insertion', specialty: 'Critical Care' }] }),
    ]);
    expect(csv.split('\n')[1]).toBe('2026-12-01,Central line insertion,Critical Care,approved,***-**-8213');
  });

  it('writes an empty cell for a missing MRN or template', () => {
    const csv = buildCasesCsv([
      row({ patient_mrn: null, case_templates: undefined as unknown as CaseCsvRow['case_templates'] }),
    ]);
    expect(csv.split('\n')[1]).toBe('2026-12-01,,,approved,');
  });

  it('never writes the raw patient identifier into the export', () => {
    const csv = buildCasesCsv([row({ patient_mrn: 'MRN-48213' })]);
    expect(csv).not.toContain('MRN-48213');
    expect(csv).toContain('***-**-8213');
  });

  it('masks the rows before they are handed to the client component', () => {
    const raw = [row({ patient_mrn: 'MRN-48213' })];
    const masked = maskCaseRowsForExport(raw);
    expect(masked[0].patient_mrn).toBe('***-**-8213');
    expect(raw[0].patient_mrn).toBe('MRN-48213');
  });
});
