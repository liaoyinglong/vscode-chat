import { Scroll, Text, View } from 'nsh';
import { Button, TitleBar, Tooltip } from 'nsh/base';
import { BotIcon, type BotIconName } from './BotIcon';
import type { PersonalAgentStatePayload } from '@vscode-chat/shared/daemonProtocol';
import { activityGroups, activityRows, rowFocus, rowTitle, sameFocus, type BotFocus, type BotPage } from './botNavigation';

const navRows = [
  { id: 'chat', icon: 'chat', label: 'Main chat' },
  { id: 'runs', icon: 'today', label: 'Today' },
  { id: 'routines', icon: 'routine', label: 'Routines' },
] as const;

export function NativeBotSidebar(props: {
  state: () => PersonalAgentStatePayload | null;
  page: () => BotPage;
  focus: () => BotFocus | null;
  navigate: (page: BotPage, focus?: BotFocus | null) => void;
  onDashboard?: () => void;
  onSync?: () => void;
  syncing?: () => boolean;
  compact?: boolean;
}) {
  const groups = () => activityRows(props.state());
  const needCount = () => groups().needs.length;
  const selected = (page: BotPage) => props.page() === page && !props.focus();
  const nav = (id: BotPage, icon: BotIconName, title: string, counter = 0) => (
    <Button
      testID={`bot-tab-${id}`}
      accessibilityLabel={title}
      class={`flex-row items-center gap-2 rounded-lg px-2.5 py-2 ${selected(id) ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
      onPress={() => props.navigate(id)}
    >
      <BotIcon name={icon} tone={selected(id) ? 'foreground' : 'muted-foreground'} />
      <Text class={`${props.compact ? '' : 'flex-1'} text-sm ${selected(id) ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>{title}</Text>
      {counter ? <View class="rounded-full bg-amber-500/15 px-1.5"><Text class="text-xs text-amber-500">{counter}</Text></View> : null}
    </Button>
  );

  if (props.compact) return (
    <View class="flex-row flex-wrap items-center gap-1 border-b border-border bg-sidebar px-2 py-1">
      {navRows.map((row) => nav(row.id, row.icon, row.id === 'chat' ? 'Chat' : row.label, row.id === 'runs' ? needCount() : 0))}
      <Button testID="bot-tab-history" class="rounded-md px-2 py-2 text-sm text-foreground" accessibilityLabel="Search history" onPress={() => props.navigate('history')}><BotIcon name="search" /></Button>
      <Button testID="bot-tab-settings" class="rounded-md px-2 py-2 text-sm text-foreground" accessibilityLabel="Settings" onPress={() => props.navigate('settings')}><BotIcon name="settings" /></Button>
      {props.onDashboard ? <Button class="rounded-md px-2 py-2 text-xs text-muted-foreground" onPress={props.onDashboard}>Dashboard</Button> : null}
    </View>
  );

  return (
    <View class="w-[226px] shrink-0 bg-sidebar border-r border-sidebar-border">
      <TitleBar class="h-[44px] justify-center px-3">
        <View class="flex-row items-center gap-2 justify-end">
          <Text class="text-xs font-semibold text-muted-foreground">DuneAgent</Text>
          <Button testID="bot-tab-history" accessibilityLabel="Search history" tooltip={<Tooltip><Text class="text-xs">Search history (Cmd/Ctrl+K)</Text></Tooltip>} class="rounded-md px-2 py-1 text-base text-muted-foreground hover:bg-sidebar-accent" onPress={() => props.navigate('history')}><BotIcon name="search" /></Button>
        </View>
      </TitleBar>
      <View class="px-3 pt-1 pb-3 gap-3">
        <View class="flex-row items-center gap-2.5 px-1">
          <View class="h-9 w-9 rounded-xl bg-primary items-center justify-center">
            <Text class="text-lg font-semibold text-primary-foreground">D</Text>
          </View>
          <View class="flex-1 gap-0.5">
            <Text class="text-sm font-semibold text-foreground" style={{ numberOfLines: 1 }}>{props.state()?.profile.name ?? 'Personal Agent'}</Text>
            <View class="flex-row items-center gap-1.5">
              <View class={`h-1.5 w-1.5 rounded-full ${props.state()?.connectionState === 'ready' ? 'bg-green-500' : 'bg-muted-foreground'}`} />
              <Text class="text-[11px] text-muted-foreground">{props.state()?.connectionState === 'ready' ? 'Available' : 'Offline'}</Text>
            </View>
          </View>
        </View>
        <View class="gap-0.5">
          {navRows.map((row) => nav(row.id, row.icon, row.label, row.id === 'runs' ? needCount() : 0))}
        </View>
      </View>
      <Scroll class="flex-1 min-h-0" contentClass="px-3 pb-3 gap-4">
        {activityGroups.map((group) => {
          const rows = () => groups()[group.id];
          return rows().length || group.id === 'needs' ? (
            <View class="gap-1">
              <View class="flex-row items-center justify-between px-2">
                <Text class="text-[11px] font-semibold text-muted-foreground">{group.title}</Text>
                {rows().length ? <Text class="text-[11px] text-muted-foreground">{rows().length}</Text> : null}
              </View>
              {!rows().length ? <Text class="px-2 py-1 text-[11px] text-muted-foreground">All caught up</Text> : rows().slice(0, group.id === 'recent' ? 4 : 8).map((row) => (
                <Button
                  testID={`sidebar-${rowFocus(row).kind}-${rowFocus(row).id}`}
                  class={`flex-row items-center gap-2 rounded-md px-2 py-2 ${props.page() === 'runs' && sameFocus(props.focus(), rowFocus(row)) ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
                  onPress={() => props.navigate('runs', rowFocus(row))}
                >
                  <View class="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: group.color }} />
                  <Text class="flex-1 text-xs text-foreground" style={{ numberOfLines: 1 }}>{rowTitle(row)}</Text>
                </Button>
              ))}
            </View>
          ) : null;
        })}
      </Scroll>
      <View class="px-3 py-2 gap-0.5 border-t border-sidebar-border">
        {nav('items', 'items', 'Items')}
        {nav('memory', 'memory', 'Memory')}
        {nav('settings', 'settings', 'Settings')}
        {props.onDashboard ? (
          <Button class="flex-row items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-sidebar-accent" onPress={props.onDashboard}>
            <BotIcon name="dashboard" />
            <Text class="text-sm text-muted-foreground">Dashboard</Text>
          </Button>
        ) : null}
        {props.onSync && props.state()?.connectionState !== 'ready' ? (
          <Button class="rounded-md px-2 py-2 text-xs text-muted-foreground" disabled={props.syncing?.()} onPress={props.onSync}> {props.syncing?.() ? 'Connecting…' : 'Reconnect'}</Button>
        ) : null}
      </View>
    </View>
  );
}
