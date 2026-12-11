import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Button, Input, SegmentedControl, type InputProps } from "glisse";

interface SoftInputProps extends Omit<InputProps, "value" | "onValueChange" | "size"> {
  value: string;
  onValueChange: (value: string) => void;
}

/**
 * Glisse Liquid Glass input, keeping the SoftInput API used across the app.
 */
export function SoftInput({ value, onValueChange, ...props }: SoftInputProps) {
  return (
    <Input
      value={value}
      onValueChange={onValueChange}
      {...props}
      size="lg"
    />
  );
}

interface SoftButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "glass" | "filled" | "destructive";
  tint?: string;
  icon?: ReactNode;
}

/**
 * Glisse Liquid Glass button, keeping the SoftButton API used across the app.
 */
export function SoftButton({
  variant = "glass",
  tint,
  icon,
  children,
  type = "button",
  ...props
}: SoftButtonProps) {
  return (
    <Button
      type={type}
      size="lg"
      variant={variant === "filled" ? "filled" : "glass"}
      destructive={variant === "destructive"}
      tint={tint}
      icon={icon}
      {...props}
    >
      {children}
    </Button>
  );
}

export interface SoftSegmentItem {
  value: string;
  label: ReactNode;
}

interface SoftSegmentedProps {
  items: SoftSegmentItem[];
  value: string;
  onValueChange: (value: string) => void;
  className?: string;
}

/**
 * Glisse Liquid Glass segmented control, keeping the SoftSegmented API used across the app.
 */
export function SoftSegmented({
  items,
  value,
  onValueChange,
  className = "",
}: SoftSegmentedProps) {
  return (
    <SegmentedControl
      data-no-tab-swipe
      size="lg"
      className={className}
      items={items}
      value={value}
      onValueChange={onValueChange}
    />
  );
}
