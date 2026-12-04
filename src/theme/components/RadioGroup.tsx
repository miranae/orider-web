import { useId, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "./cn";
import { Stack } from "./Stack";
import { Text } from "./Text";

export interface RadioOption<Value extends string> {
  value: Value;
  label: string;
  description: string;
  icon?: ReactNode;
}

export interface RadioGroupProps<Value extends string> {
  legend: string;
  intro?: ReactNode;
  options: readonly RadioOption<Value>[];
  value?: Value;
  onChange: (value: Value) => void;
  disabled?: boolean;
}

function selectEndpoint(event: KeyboardEvent<HTMLFieldSetElement>) {
  if (event.key !== "Home" && event.key !== "End") return;
  if (!(event.target instanceof HTMLInputElement) || event.target.type !== "radio") return;
  const radios = event.currentTarget.querySelectorAll<HTMLInputElement>('input[type="radio"]:enabled');
  const radio = event.key === "Home" ? radios[0] : radios[radios.length - 1];
  if (!radio) return;
  event.preventDefault();
  radio.focus();
  radio.click();
}

export function RadioGroup<Value extends string>({ legend, intro, options, value, onChange, disabled }: RadioGroupProps<Value>) {
  const id = useId();
  return (
    <fieldset className="ds-radio-group" disabled={disabled} onKeyDown={selectEndpoint}>
      <Text as="legend" variant="bodyMedium" weight={600}>{legend}</Text>
      <Stack gap="var(--space-2)">
        {intro}
        {options.map((option, index) => {
          const nameId = `${id}-${index}-name`;
          const descriptionId = `${id}-${index}-description`;
          return (
            <label key={option.value} className={cn("ds-radio-option", option.icon != null && "ds-radio-option--icon")}>
              {option.icon != null && <span className="ds-radio-option__icon" aria-hidden="true">{option.icon}</span>}
              <span className="ds-radio-option__copy">
                <Text id={nameId} variant="bodySmall" weight={600}>{option.label}</Text>
                <Text id={descriptionId} variant="caption" tone="tertiary">{option.description}</Text>
              </span>
              <input type="radio" name={id} value={option.value} checked={value === option.value}
                aria-labelledby={nameId} aria-describedby={descriptionId} onChange={() => onChange(option.value)} />
            </label>
          );
        })}
      </Stack>
    </fieldset>
  );
}
