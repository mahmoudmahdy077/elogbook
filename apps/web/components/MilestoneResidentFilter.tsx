'use client';

import { useRouter } from 'next/navigation';

interface MilestoneResidentFilterProps {
  tenantSlug: string;
  residents: { id: string; full_name: string }[];
  selectedResidentId: string;
}

export default function MilestoneResidentFilter({
  tenantSlug,
  residents,
  selectedResidentId,
}: MilestoneResidentFilterProps) {
  const router = useRouter();

  return (
    <select
      value={selectedResidentId}
      onChange={(e) => {
        const val = e.target.value;
        const params = new URLSearchParams();
        if (val) params.set('resident', val);
        router.push(`/${tenantSlug}/milestones${params.toString() ? '?' + params.toString() : ''}`);
      }}
      className="rounded-xl bg-surface-solid border border-border p-2.5 text-sm"
      aria-label="Select resident"
    >
      <option value="">Select a Resident</option>
      {residents.map((r) => (
        <option key={r.id} value={r.id}>
          {r.full_name}
        </option>
      ))}
    </select>
  );
}
