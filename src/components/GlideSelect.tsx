import Runtime from './GlideSelectRuntime.jsx';

export interface GlideSelectOption {
  value: string;
  label: string;
  tag?: string;
  group?: string;
  keywords?: string;
}

interface GlideSelectProps {
  options: readonly GlideSelectOption[];
  value: string;
  onChange: (value: string) => void;
  labelledBy?: string;
  describedBy?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  ariaLabel?: string;
  showTags?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  grouped?: boolean;
  menuWidth?: number;
}

export function GlideSelect({
  options,
  value,
  onChange,
  labelledBy,
  describedBy,
  placeholder = 'Select an option…',
  disabled = false,
  required = false,
  invalid,
  ariaLabel = 'Select option',
  showTags = true,
  searchable = false,
  searchPlaceholder = 'Search versions…',
  emptyText = 'No matching versions found.',
  grouped,
  menuWidth = 340,
}: GlideSelectProps) {
  return (
    <Runtime
      options={options}
      value={value}
      onChange={(nextValue) => onChange(nextValue)}
      labelledBy={labelledBy}
      describedBy={describedBy}
      placeholder={placeholder}
      disabled={disabled}
      required={required}
      invalid={invalid}
      ariaLabel={ariaLabel}
      showTags={showTags}
      searchable={searchable}
      searchPlaceholder={searchPlaceholder}
      emptyText={emptyText}
      grouped={grouped}
      accentColor="#A78BFA"
      surfaceColor="#1C1728"
      highlightColor="#2C2140"
      textColor="#F3EEFC"
      size="lg"
      radius={11}
      menuWidth={menuWidth}
      className="ncraft-glide-select"
    />
  );
}
