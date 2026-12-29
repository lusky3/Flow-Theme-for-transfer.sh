import { useState, type Dispatch } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface PasswordFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onChange: Dispatch<string>;
  readonly error?: string;
  readonly describedBy?: string;
  /** `new-password` on upload keeps managers from offering to save a throwaway password. */
  readonly autoComplete?: string;
}

function ToggleButton({
  shown,
  onToggle,
}: {
  readonly shown: boolean;
  readonly onToggle: () => void;
}) {
  const Icon = shown ? EyeOff : Eye;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={shown}
      aria-label="Show password"
      title={shown ? 'Hide password' : 'Show password'}
      className="btn btn-secondary px-3"
    >
      <Icon className="w-4 h-4" aria-hidden="true" />
    </button>
  );
}

function joinIds(...ids: (string | false | undefined)[]): string | undefined {
  return ids.filter(Boolean).join(' ') || undefined;
}

/** A password input with a show/hide control. */
export function PasswordField({
  id,
  label,
  value,
  onChange,
  error,
  describedBy,
  autoComplete = 'off',
}: PasswordFieldProps) {
  const [shown, setShown] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-1">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          autoComplete={autoComplete}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={joinIds(error && `${id}-error`, describedBy)}
          className="min-w-0 flex-1 px-3 py-2 border rounded-lg bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-700 aria-[invalid=true]:border-red-500"
        />
        <ToggleButton
          shown={shown}
          onToggle={() => {
            setShown((v) => !v);
          }}
        />
      </div>
      {error && (
        <p id={`${id}-error`} className="text-xs text-red-600 dark:text-red-400 mt-1">
          {error}
        </p>
      )}
    </div>
  );
}
