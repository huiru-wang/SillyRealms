import {useId, useState, type ComponentProps, type ReactNode} from 'react';
import {Trash2} from 'lucide-react';
import {ConfirmDeleteDialog, type DeleteConfirmation} from './ConfirmDeleteDialog.js';
import {Select} from './Select.js';

type SelectFieldProps = Omit<ComponentProps<typeof Select>, 'aria-label' | 'aria-labelledby' | 'optionAction'> & {
  label: string;
  fieldClassName?: string;
  labelClassName?: string;
  labelAction?: ReactNode;
  getDeleteConfirmation?: (value: string, name: string) => DeleteConfirmation | undefined;
};

export function SelectField({label, fieldClassName = 'sr-field', labelClassName, labelAction, getDeleteConfirmation, ...props}: SelectFieldProps) {
  const labelId = useId();
  const [confirmation, setConfirmation] = useState<DeleteConfirmation>();

  return <div className={fieldClassName}>
    <div className={labelClassName}>
      <span className="sr-field-caption" id={labelId}>{label}</span>
      {labelAction}
    </div>
    <Select {...props} aria-label={label} aria-labelledby={labelId}
      optionAction={getDeleteConfirmation && ((value, name) => {
        const target = getDeleteConfirmation(value, name);
        if (target) return {label: target.title, icon: <Trash2 size={16}/>, run: () => setConfirmation(target)};
      })}/>
    {confirmation && <ConfirmDeleteDialog {...confirmation} onClose={() => setConfirmation(undefined)}/>}
  </div>;
}
