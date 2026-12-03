'use client';

interface DutyPeriod {
  shift_date: string;
  hours_worked: number;
  shift_type: 'call' | 'clinic' | 'vacation' | 'weekend' | 'regular';
}

function getWeekStart(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  return d;
}

function getDaysInWeek(weekStart: Date): Date[] {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });
}

export default function DutyHoursChart({ periods }: { periods: DutyPeriod[] }) {
  const today = new Date();
  const latestWeekStart = getWeekStart(today);
  const days = getDaysInWeek(latestWeekStart);
  const periodMap = new Map<string, number>();
  for (const p of periods) {
    const curr = periodMap.get(p.shift_date) || 0;
    periodMap.set(p.shift_date, curr + (p.hours_worked || 0));
  }

  const totalWeek = days.reduce((sum, d) => {
    const key = d.toISOString().split('T')[0];
    return sum + (periodMap.get(key) || 0);
  }, 0);

  const isViolation = totalWeek > 80;

  const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return (
    <div>
      <div className="br-strip" style={{ alignItems: 'flex-end' }}>
        <div>
          <h3 className="br-section-title">This week</h3>
          <p className="br-section-note">Hours recorded per day. The bar is scaled to a 24-hour day.</p>
        </div>
        {isViolation && (
          <span className="br-chip br-chip--danger">Violation: {totalWeek}h above 80h</span>
        )}
      </div>
      <div className="br-figures br-figures--three" style={{ marginTop: 16 }}>
        <div className="br-figure">
          <p className="br-figure__value" style={{ fontSize: '1.25rem' }}>{latestWeekStart.toISOString().split('T')[0]}</p>
          <p className="br-figure__label">Week of</p>
        </div>
        <div className="br-figure">
          <p className="br-figure__value">{totalWeek}h</p>
          <p className="br-figure__label">Total hours</p>
        </div>
        <div className="br-figure">
          <p className="br-figure__value">{(totalWeek / 7).toFixed(1)}h</p>
          <p className="br-figure__label">Average per day</p>
        </div>
      </div>
      <div className="br-week" role="img" aria-label={`Duty hours for the week of ${latestWeekStart.toISOString().split('T')[0]}: ${days.map((day, index) => `${weekdayLabels[index]} ${periodMap.get(day.toISOString().split('T')[0]) || 0} hours`).join(', ')}`}>
        {days.map((day, index) => {
          const key = day.toISOString().split('T')[0];
          const hours = periodMap.get(key) || 0;
          return (
            <div key={key} className="br-week__day" title={`${key}: ${hours}h`}>
              <span className="br-week__hours">{hours}h</span>
              <div className="br-week__track">
                <div
                  className="br-week__bar"
                  style={{ height: `${Math.min(100, (hours / 24) * 100)}%` }}
                />
              </div>
              <span className="br-week__label">{weekdayLabels[index]}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
