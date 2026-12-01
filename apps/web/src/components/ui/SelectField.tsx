import {useId, type ComponentProps, type ReactNode} from 'react';
import {Select} from './Select';

type SelectFieldProps = Omit<ComponentProps<typeof Select>, 'aria-label' | 'aria-labelledby'> & {
  label: string;
  fieldClassName?: string;
  labelClassName?: string;
  labelAction?: ReactNode;
};

export function SelectField({label, fieldClassName = 'sr-field', labelClassName, labelAction, ...props}: SelectFieldProps) {
  const labelId = useId();
  return <div className={fieldClassName}>
    <div className={labelClassName}>
      <span className="sr-field-caption" id={labelId}>{label}</span>
      {labelAction}
    </div>
    <Select {...props} aria-label={label} aria-labelledby={labelId}/>
  </div>;
}
