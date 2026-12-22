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
        Pickup
        <select
          className="input-field min-h-11 max-w-full text-base font-normal"
          value={value ?? ''}
          disabled={disabled || !options.length}
          onChange={(e) => change(options.find((time) => time === e.target.value))}
        >
          <option value="">{options.length ? 'No preference' : 'No listed pickup times'}</option>
          {options.map((time) => (
            <option key={time} value={time}>
              {time === 'listed' ? 'Any with aftercare' : `${time} or later`}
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
          {value === 'listed'
            ? 'Only sessions with a separate late pickup match.'
            : 'Includes camps that run this late and camps with late pickup, which may cost extra.'}{' '}
          Many camps haven’t listed their hours. Check fees and availability with the provider.
        </p>
      )}
    </div>
  );
}
