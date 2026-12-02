import { escapeCsvCell } from './csv';

export interface CaseCsvRow {
  id: string;
  case_date: string;
  patient_mrn: string | null;
  status: string;
  case_templates:
    | { name: string; specialty: string }
    | { name: string; specialty: string }[]
    | null
    | undefined;
}

/** The case list exports exactly the rows it was given: the current page. */
export function buildCasesCsv(entries: CaseCsvRow[]): string {
  const headers = ['Case Date', 'Template', 'Specialty', 'Status', 'MRN'];
  const rows = entries.map((entry) => {
    const template = Array.isArray(entry.case_templates)
      ? entry.case_templates[0]
      : entry.case_templates;
    return [
      entry.case_date,
      template?.name ?? '',
      template?.specialty ?? '',
      entry.status,
      entry.patient_mrn ?? '',
    ];
  });
  return [headers, ...rows].map((cells) => cells.map(escapeCsvCell).join(',')).join('\n');
}
