import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { Annotation, Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { indentWithTab } from '@codemirror/commands';
import { languages } from '@codemirror/language-data';

export interface WorkspaceSourceEditorHandle {
  focus: () => void;
}

interface Props {
  value: string;
  language: string;
  placeholder: string;
  onChange: (value: string) => void;
  onSave: () => void;
}

// বাংলা মন্তব্য: বাইরের preview/file update-কে user edit হিসেবে ফেরত পাঠাব না।
const externalUpdate = Annotation.define<boolean>();
const theme = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: '#060910', color: '#cffafe', fontSize: '12px' },
    '.cm-scroller': { overflow: 'auto', fontFamily: 'inherit' },
    '.cm-content': { padding: '12px 0', caretColor: '#67e8f9' },
    '.cm-gutters': { backgroundColor: '#080c15', color: '#64748b', borderColor: '#1e293b' },
    '&.cm-focused': { outline: 'none' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: '#162132' },
    '.cm-panels': { backgroundColor: '#0b101b', color: '#e2e8f0' },
  },
  { dark: true }
);

export const WorkspaceSourceEditor = forwardRef<WorkspaceSourceEditorHandle, Props>(
  function WorkspaceSourceEditor(props, ref) {
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<EditorView | null>(null);
    const latest = useRef(props);
    latest.current = props;
    const language = useRef(new Compartment());
    const hint = useRef(new Compartment());

    useImperativeHandle(ref, () => ({ focus: () => view.current?.focus() }), []);

    useEffect(() => {
      if (!host.current) return;
      const editor = new EditorView({
        parent: host.current,
        state: EditorState.create({
          doc: latest.current.value,
          extensions: [
            basicSetup,
            theme,
            EditorState.tabSize.of(2),
            EditorView.contentAttributes.of({ 'aria-label': 'Code editor' }),
            hint.current.of(placeholder(latest.current.placeholder)),
            language.current.of([]),
            // বাংলা মন্তব্য: পুরোনো Ctrl/Cmd+S preview চুক্তি ও Tab indentation অক্ষুণ্ণ।
            keymap.of([
              {
                key: 'Mod-s',
                run: () => {
                  latest.current.onSave();
                  return true;
                },
              },
              indentWithTab,
            ]),
            EditorView.updateListener.of((update) => {
              if (
                update.docChanged &&
                !update.transactions.some((t) => t.annotation(externalUpdate))
              ) {
                latest.current.onChange(update.state.doc.toString());
              }
            }),
          ],
        }),
      });
      view.current = editor;
      return () => {
        editor.destroy();
        view.current = null;
      };
    }, []);

    useEffect(() => {
      const editor = view.current;
      if (editor && editor.state.doc.toString() !== props.value) {
        editor.dispatch({
          changes: { from: 0, to: editor.state.doc.length, insert: props.value },
          annotations: externalUpdate.of(true),
        });
      }
    }, [props.value]);

    useEffect(() => {
      view.current?.dispatch({ effects: hint.current.reconfigure(placeholder(props.placeholder)) });
    }, [props.placeholder]);

    useEffect(() => {
      const editor = view.current;
      let cancelled = false;
      // বাংলা মন্তব্য: শুধু সক্রিয় ভাষার parser ডাউনলোড; দ্রুত tab/language switch-এ পুরোনো ফল বাতিল।
      const description = languages.find(
        (item) =>
          item.name.toLowerCase() === props.language.toLowerCase() ||
          item.alias.some((alias) => alias.toLowerCase() === props.language.toLowerCase())
      );
      editor?.dispatch({ effects: language.current.reconfigure([]) });
      if (description) {
        void description
          .load()
          .then((support) => {
            if (!cancelled) editor?.dispatch({ effects: language.current.reconfigure(support) });
          })
          .catch((error: unknown) => {
            // বাংলা মন্তব্য: offline parser load ব্যর্থ হলেও plain-text edit/save কার্যকর থাকে।
            console.warn('Workspace syntax parser unavailable:', error);
          });
      }
      return () => {
        cancelled = true;
      };
    }, [props.language]);

    return <div ref={host} className="h-full min-h-0 flex-1 overflow-hidden" />;
  }
);
