import type { PickupTime } from '@/lib/aftercare';

export function AftercareFilter({
  options,
  value,
  change,
  disabled,
}: {
  options: PickupTime[];
  value?: PickupTime;
  change: (next?: PickupTime) => void;
  disabled: boolean;
}) {
  return (
    <div className="my-3 space-y-1">
      <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        Aftercare
        <select
          className="input-field min-h-11 max-w-full text-base font-normal"
          value={value ?? ''}
          disabled={disabled || !options.length}
          onChange={(e) => change(options.find((time) => time === e.target.value))}
        >
          <option value="">{options.length ? 'No preference' : 'No listed pickup times'}</option>
          {options.map((time) => (
            <option key={time} value={time}>
              {time === 'listed' ? 'Any listed pickup time' : `${time} or later`}
            </option>
          ))}
        </select>
      </label>
      {!disabled && !options.length && (
        <p className="text-sm">
          No pickup times are listed for this search. Ask the provider about aftercare.
        </p>
      )}
      {value && (
        <p className="text-sm">
          Only sessions with a listed late pickup time match. Many camps haven’t listed aftercare hours. Check
          fees and availability with the provider.
        </p>
      )}
    </div>
  );
}
