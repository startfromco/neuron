import { useId, type ComponentProps } from 'react';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/** A dropdown's label. A click on it goes to the field and opens nothing, as a text field's does. */
export function ChoiceLabel({
  htmlFor,
  ...props
}: Omit<ComponentProps<typeof Label>, 'htmlFor' | 'onClick'> & { htmlFor: string }) {
  return (
    <Label
      htmlFor={htmlFor}
      onClick={(e) => {
        e.preventDefault(); // it would press the field, which opens it or not by how it was last used
        document.getElementById(htmlFor)?.focus();
      }}
      {...props}
    />
  );
}

/** One of a few options, shadcn's Select with its label beside it; the parent is the row. */
export function ChoiceField<T extends string>({
  label,
  labelClassName,
  options,
  value,
  disabled,
  onChoose,
  ...trigger
}: {
  /** Without one, give an `aria-label`. */
  label?: string;
  labelClassName?: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChoose: (value: T) => void;
} & Omit<ComponentProps<typeof SelectTrigger>, 'id' | 'children' | 'value'>) {
  const id = useId();
  return (
    <>
      {label && (
        <ChoiceLabel htmlFor={id} className={labelClassName}>
          {label}
        </ChoiceLabel>
      )}
      <Select value={value} disabled={disabled} onValueChange={onChoose}>
        <SelectTrigger {...trigger} id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
