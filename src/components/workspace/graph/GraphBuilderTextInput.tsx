type GraphBuilderTextInputProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className: string;
  autoFocus?: boolean;
};

export function GraphBuilderTextInput({
  value,
  onChange,
  placeholder,
  className,
  autoFocus = false,
}: GraphBuilderTextInputProps) {
  return (
    <input
      type="text"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      autoFocus={autoFocus}
      className={className}
    />
  );
}
