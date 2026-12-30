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
  folder: 'M2 4.5 Q2 3.5 3 3.5 H6.5 L8 5 H13 Q14 5 14 6 V12 Q14 13 13 13 H3 Q2 13 2 12 Z',
  branch: 'M5 3 V13 M5 5 A1.5 1.5 0 1 1 5 2 M5 14 A1.5 1.5 0 1 1 5 11 M11 5.5 A1.5 1.5 0 1 1 11 2.5 M11 5.5 C11 8.5 5 8 5 11',
  home: 'M2.5 7.5 L8 2.8 L13.5 7.5 M4 6.5 V13 H12 V6.5',
  chevronRight: 'M6 4 L10 8 L6 12',
  chevronDown: 'M4 6 L8 10 L12 6',
  back: 'M10 4 L6 8 L10 12',
  user: 'M8 8 A2.7 2.7 0 1 0 8 2.6 A2.7 2.7 0 1 0 8 8 M3 13.5 C3.4 10.8 5.5 9.8 8 9.8 C10.5 9.8 12.6 10.8 13 13.5',
  sidebar: 'M2.5 3.5 H13.5 Q14 3.5 14 4 V12 Q14 12.5 13.5 12.5 H2.5 Q2 12.5 2 12 V4 Q2 3.5 2.5 3.5 Z M6 3.5 V12.5',
  archive: 'M2 3.5 H14 V6 H2 Z M3.2 6 V12.5 Q3.2 13.5 4.2 13.5 H11.8 Q12.8 13.5 12.8 12.5 V6 M6.5 9 H9.5',
  newChat: 'M12.5 2.5 L13.5 3.5 L7 10 L5 10.5 L5.5 8.5 Z M3 4.5 H7.5 M3 4.5 V13 H11.5 V8.5',
  thumbsUp: 'M5.5 7.2 V13.2 H3.2 Q2.5 13.2 2.5 12.5 V8 Q2.5 7.2 3.2 7.2 Z M5.5 7.2 L8.1 2.8 Q8.5 2.2 9.2 2.4 Q9.8 2.7 9.7 3.5 L9.2 6.5 H12.4 Q13.4 6.5 13.2 7.6 L12.4 12.2 Q12.2 13.2 11.2 13.2 H5.5',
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
