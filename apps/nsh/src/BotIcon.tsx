import { Canvas, Path2D, token } from 'nsh';

const paths = {
  chat: 'M3 3.5 H12.8 Q14.5 3.5 14.5 5.2 V10.2 Q14.5 12 12.8 12 H6.5 L3 14.5 V12 H2.5 Q1.5 12 1.5 10.2 V5.2 Q1.5 3.5 3 3.5 Z M5 7 H11 M5 9.5 H9',
  today: 'M3 4 H13 Q14 4 14 5 V13 Q14 14 13 14 H3 Q2 14 2 13 V5 Q2 4 3 4 Z M2 7 H14 M5 2 V5 M11 2 V5 M5 10 H8',
  routine: 'M13.5 5 A6 6 0 1 0 14 9 M13.5 1.5 V5 H10',
  search: 'M11.5 7 A4.5 4.5 0 1 1 2.5 7 A4.5 4.5 0 1 1 11.5 7 M10.3 10.3 L14 14',
  memory: 'M3 2.5 H13 V13.5 H3 Z M5.5 5.5 H10.5 M5.5 8 H10.5 M5.5 10.5 H9',
  items: 'M3 2.5 H13.5 V13.5 H3 Z M5 8 L7.2 10 L11 5.8',
  settings: 'M8 2 V4 M8 12 V14 M2 8 H4 M12 8 H14 M3.75 3.75 L5.2 5.2 M10.8 10.8 L12.25 12.25 M12.25 3.75 L10.8 5.2 M5.2 10.8 L3.75 12.25 M11.4 8 A3.4 3.4 0 1 1 4.6 8 A3.4 3.4 0 1 1 11.4 8',
  dashboard: 'M2 2 H7 V7 H2 Z M9 2 H14 V7 H9 Z M2 9 H7 V14 H2 Z M9 9 H14 V14 H9 Z',
  quote: 'M2 4 H7 V9 H4.5 L3 12 H1.5 L3.5 9 H2 Z M9 4 H14 V9 H11.5 L10 12 H8.5 L10.5 9 H9 Z',
  quick: 'M9 1.5 L2.5 9 H7.5 L6.8 14.5 L13.5 7 H8.5 Z',
  copy: 'M6 6 H14 V14 H6 Z M10 6 V2 H2 V10 H6',
  delete: 'M2 4 H14 M5 4 V2 H11 V4 M4 4 L5 14 H11 L12 4 M7 7 V11 M9 7 V11',
  close: 'M4 4 L12 12 M12 4 L4 12',
  check: 'M3 8 L6.7 11.5 L13 4.5',
  plus: 'M8 3 V13 M3 8 H13',
  send: 'M8 13 V3 M4 7 L8 3 L12 7',
} as const;
export type BotIconName = keyof typeof paths;

/** The app's small line icons are drawn by NSH and follow the active theme. */
export function BotIcon(props: { name: BotIconName; tone?: 'foreground' | 'muted-foreground' | 'destructive' | 'primary-foreground'; size?: number }) {
  return <Canvas
    accessible={false}
    style={{ width: props.size ?? 16, height: props.size ?? 16, flexShrink: 0 }}
    draw={(context, size) => {
      context.scale(size.width / 16, size.height / 16);
      context.strokeStyle = token(props.tone ?? 'muted-foreground');
      context.lineWidth = 1.4;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.stroke(new Path2D(paths[props.name]));
    }}
  />;
}
