import * as stylex from '@stylexjs/stylex';
import { onCleanup, onMount, Show } from 'solid-js';
import { CloseIcon } from './Icons';

export interface PreviewImageItem {
  id: string;
  token: string;
  dataUrl: string;
  name?: string;
}

const styles = stylex.create({
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 100,
    backgroundColor: 'rgba(0, 0, 0, 0.76)',
    backdropFilter: 'blur(4px)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
    gap: '10px',
  },
  topBar: {
    width: '100%',
    maxWidth: '92vw',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '12px',
    color: '#f4f4f5',
    fontSize: '12px',
  },
  meta: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    minWidth: 0,
  },
  tokenBadge: {
    fontFamily: 'var(--vscode-editor-font-family, monospace)',
    fontSize: '11px',
    padding: '2px 7px',
    borderRadius: '999px',
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    color: '#ffffff',
    flexShrink: 0,
  },
  fileName: {
    color: 'rgba(255, 255, 255, 0.78)',
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  controls: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  navBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '26px',
    padding: '0 8px',
    borderRadius: '6px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.2)',
    backgroundColor: {
      default: 'rgba(255, 255, 255, 0.08)',
      ':hover': 'rgba(255, 255, 255, 0.18)',
    },
    color: '#ffffff',
    fontSize: '12px',
    cursor: 'pointer',
  },
  closeBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '28px',
    height: '28px',
    borderRadius: '999px',
    borderWidth: 0,
    borderStyle: 'none',
    backgroundColor: {
      default: 'rgba(255, 255, 255, 0.12)',
      ':hover': 'rgba(255, 255, 255, 0.24)',
    },
    color: '#ffffff',
    cursor: 'pointer',
  },
  stage: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    maxWidth: '92vw',
    maxHeight: '82vh',
  },
  img: {
    maxWidth: '92vw',
    maxHeight: '82vh',
    objectFit: 'contain',
    borderRadius: '10px',
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'rgba(255, 255, 255, 0.16)',
    boxShadow: '0 16px 48px rgba(0, 0, 0, 0.45)',
    display: 'block',
  },
});

export function ImagePreviewModal(props: {
  images: PreviewImageItem[];
  index: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const current = () => props.images[props.index] ?? props.images[0];
  const hasMultiple = () => props.images.length > 1;

  const goPrev = () => {
    if (!hasMultiple()) return;
    props.onChangeIndex((props.index - 1 + props.images.length) % props.images.length);
  };

  const goNext = () => {
    if (!hasMultiple()) return;
    props.onChangeIndex((props.index + 1) % props.images.length);
  };

  onMount(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        props.onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    onCleanup(() => document.removeEventListener('keydown', onKeyDown));
  });

  return (
    <Show when={current()}>
      {(img) => (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${img().token}`}
          {...stylex.props(styles.backdrop)}
          onClick={() => props.onClose()}
        >
          <div {...stylex.props(styles.topBar)} onClick={(e) => e.stopPropagation()}>
            <div {...stylex.props(styles.meta)}>
              <span {...stylex.props(styles.tokenBadge)}>{img().token}</span>
              <Show when={img().name}>
                <span {...stylex.props(styles.fileName)}>{img().name}</span>
              </Show>
              <Show when={hasMultiple()}>
                <span {...stylex.props(styles.fileName)}>
                  {props.index + 1} / {props.images.length}
                </span>
              </Show>
            </div>
            <div {...stylex.props(styles.controls)}>
              <Show when={hasMultiple()}>
                <button type="button" {...stylex.props(styles.navBtn)} onClick={goPrev}>
                  Prev
                </button>
                <button type="button" {...stylex.props(styles.navBtn)} onClick={goNext}>
                  Next
                </button>
              </Show>
              <button
                type="button"
                aria-label="Close preview"
                title="Close (Esc)"
                {...stylex.props(styles.closeBtn)}
                onClick={() => props.onClose()}
              >
                <CloseIcon size={13} />
              </button>
            </div>
          </div>

          <div {...stylex.props(styles.stage)} onClick={(e) => e.stopPropagation()}>
            <img src={img().dataUrl} alt={img().token} {...stylex.props(styles.img)} />
          </div>
        </div>
      )}
    </Show>
  );
}
