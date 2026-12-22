import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}));

import MilestoneResidentFilter from '../MilestoneResidentFilter';

describe('MilestoneResidentFilter', () => {
  beforeEach(() => {
    push.mockClear();
  });

  it('navigates to the selected resident and clears the filter', () => {
    render(
      <MilestoneResidentFilter
        tenantSlug="demo"
        residents={[
          { id: 'res-1', full_name: 'Dr One' },
          { id: 'res-2', full_name: 'Dr Two' },
        ]}
        selectedResidentId=""
      />,
    );

    const select = screen.getByLabelText('Select resident');
    fireEvent.change(select, { target: { value: 'res-2' } });
    expect(push).toHaveBeenLastCalledWith('/demo/milestones?resident=res-2');

    fireEvent.change(screen.getByLabelText('Select resident'), { target: { value: '' } });
    expect(push).toHaveBeenLastCalledWith('/demo/milestones');
  });
});
