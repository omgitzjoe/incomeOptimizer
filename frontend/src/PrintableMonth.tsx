// The distributed Android launcher uses the web renderer. The native Expo
// development target has no browser print dialog.
export type PrintableMonthProps = {
  household: number; month: string; reportEnd: string; onClose: () => void;
};

export function PrintableMonth(_props: PrintableMonthProps) {
  return null;
}
