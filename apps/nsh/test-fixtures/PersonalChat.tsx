import { mount, signal, Text, View } from 'nsh';
import { Button } from 'nsh/base';
import {
  applyPersonalAgentLiveEvent,
  type PersonalAgentStatePayload,
} from '@vscode-chat/client-core';
import type { DaemonBroadcastEvent } from '@vscode-chat/shared/daemonProtocol';
import { PersonalAgentNativeView } from '../src/PersonalAgentNativeView';
import type { NativeImageAttachment } from '../src/NativeChatComposer';

const state = signal<PersonalAgentStatePayload>({
  profile: {
    id: 'main',
    name: 'Personal Agent',
    persona: '',
    backendAgentId: 'pi',
    sessionId: 'fixture',
    workspaceCwd: '/repo',
    workspaceKey: '/repo',
    autoApproveProjectDispatch: false,
    autoApproveWorkspaces: [],
    maxAutoTurnsPerTask: 10,
    dispatchCooldownSeconds: 0,
    updatedAt: 1,
  },
  connectionState: 'ready',
  session: {
    id: 'fixture',
    title: 'Demo',
    createdAt: 1,
    updatedAt: 1,
    turns: [
      { id: 'user-1', role: 'user', text: 'Review today’s changes.', createdAt: 1760000000000 },
      {
        id: 'response-1',
        role: 'assistant',
        text: '## Review complete\n\n**Two changes** are ready to review.\n\n> Check the migration before release.\n\n[Release notes](https://example.com)\n\n```ts\nconst ok = true;\n```',
        thought: 'Inspect changed files.',
        toolCalls: [
          {
            sessionId: 'fixture',
            toolCallId: 'read',
            title: 'Read changelog',
            status: 'completed',
            rawInput: { path: 'CHANGELOG.md' },
            rawOutput: 'Two changes',
          },
        ],
        createdAt: 1760000000100,
        completedAt: 1760000002500,
      },
    ],
  },
  sessionConfig: {
    modelId: 'demo',
    modelName: 'Demo model',
    modelConfigId: 'model',
    availableModels: [
      { value: 'demo', name: 'Demo model' },
      { value: 'other', name: 'Other model' },
    ],
    effortId: 'high',
    effortConfigId: 'effort',
    availableEfforts: [{ value: 'high', name: 'High' }],
  },
  isStreaming: false,
  tasks: [],
  approvals: [],
  memories: [],
  events: [],
  summaries: [],
});

function emit(event: DaemonBroadcastEvent) {
  state.set(
    applyPersonalAgentLiveEvent(state(), {
      type: 'event',
      workspaceKey: '/repo',
      agentId: state().profile.backendAgentId,
      event,
    }).next!
  );
}
const sent = signal('');
const attachmentCount = signal(0);

async function send(prompt: string, images: NativeImageAttachment[] = []) {
  sent.set(prompt);
  attachmentCount.set(images.length);
  emit({
    type: 'daemon/userTurnAppended',
    payload: {
      prompt,
      timestamp: Date.now(),
      sessionId: 'fixture',
      images: images.map((img, i) => ({
        token: `[#image${i + 1}]`,
        mimeType: img.mimeType,
        dataUrl: `data:${img.mimeType};base64,${img.data}`,
      })),
    },
  });
  emit({
    type: 'acp/agentThoughtChunk',
    payload: { sessionId: 'fixture', text: 'Checking the request' },
  });
}

mount(() => (
  <View class="flex-1 bg-background">
    <View class="h-8 flex-row items-center gap-2 border-b border-border p-1 overflow-hidden">
      <Button
        class="text-xs text-foreground px-2 py-1"
        onPress={() =>
          emit({
            type: 'acp/agentMessageChunk',
            payload: { sessionId: 'fixture', text: '**Streaming reply**\n\n> Quoted result.' },
          })
        }
      >
        Emit chunk
      </Button>
      <Button
        class="text-xs text-foreground px-2 py-1"
        onPress={() =>
          emit({
            type: 'acp/toolCall',
            payload: {
              sessionId: 'fixture',
              toolCallId: 'live',
              title: 'Read notes',
              status: 'in_progress',
            },
          })
        }
      >
        Emit tool
      </Button>
      <Button
        class="text-xs text-foreground px-2 py-1"
        onPress={() =>
          emit({
            type: 'acp/turnFinished',
            payload: { sessionId: 'fixture', stopReason: 'end_turn' },
          })
        }
      >
        Finish turn
      </Button>
      <Text testID="sent-prompt" class="flex-1 text-xs text-muted-foreground">
        {sent()}
      </Text>
      <Text testID="sent-images" class="text-xs text-muted-foreground">
        {attachmentCount()}
      </Text>
    </View>
    <PersonalAgentNativeView
      state={state}
      dashboard={() => null}
      onSwitchBackend={async (id) =>
        state.update((s) => ({ ...s, profile: { ...s.profile, backendAgentId: id } }))
      }
      busy={() => false}
      onSend={send}
      onCancel={async () =>
        emit({
          type: 'acp/turnFinished',
          payload: { sessionId: 'fixture', stopReason: 'cancelled' },
        })
      }
      onNewChat={async (prompt, images) => {
        state.update((s) => ({ ...s, session: { ...s.session!, turns: [] } }));
        if (prompt || images?.length) await send(prompt ?? '', images);
      }}
      onSwitchChat={async () => {}}
      onConfig={async (id, value) =>
        state.update((s) => ({
          ...s,
          sessionConfig: {
            ...s.sessionConfig,
            ...(id === 'model' ? { modelId: value } : { effortId: value }),
          },
        }))
      }
    />
  </View>
));
