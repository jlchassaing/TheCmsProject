import { CKEditor } from '@ckeditor/ckeditor5-react';
import {
  BlockQuote,
  Bold,
  ButtonView,
  ClassicEditor,
  Essentials,
  Heading,
  Italic,
  Link,
  List,
  Paragraph,
  Plugin,
  Table,
  TableCellProperties,
  TableProperties,
  TableToolbar,
  Underline,
  Undo,
  type Editor,
  type EditorConfig,
  type PluginConstructor,
} from 'ckeditor5';
import 'ckeditor5/ckeditor5.css';
import { useMemo, type ReactElement } from 'react';
import {
  buildMergedCkEditorExtensionConfig,
  createDefaultRichTextExtensionRegistry,
  resolveEffectiveToolbar,
  type RichTextExtensionRegistry,
  type RichTextFieldSettings,
} from '../profiles.ts';

/**
 * Fabrique utilitaire permettant à un développeur d'ajouter en quelques lignes
 * un bouton personnalisé dans la barre d'outils CKEditor 5.
 *
 * Exemple : bouton `insertCallout` insérant un encadré éditorial conforme au
 * `serverHtmlSchema` de `calloutExtension`.
 *
 * @param options - Nom du bouton, libellé et callback exécuté au clic dans l'éditeur.
 * @returns Constructeur de plugin CKEditor 5 prêt à être passé dans `extraPlugins`.
 */
export function createToolbarButtonPlugin(options: {
  readonly name: string;
  readonly label: string;
  readonly onExecute: (editor: Editor) => void;
}): PluginConstructor<Editor> {
  return class CustomCmsToolbarButtonPlugin extends Plugin {
    public static get pluginName(): string {
      return `CmsButton_${options.name}`;
    }

    public init(): void {
      const editor = this.editor;
      editor.ui.componentFactory.add(options.name, (locale) => {
        const view = new ButtonView(locale);
        view.set({
          label: options.label,
          withText: true,
          tooltip: true,
        });
        view.on('execute', () => {
          options.onExecute(editor);
        });
        return view;
      });
    }
  };
}

/**
 * Plugin CKEditor 5 par défaut illustrant l'ajout du bouton `insertCallout`
 * (synchronisé avec `calloutExtension` côté validateur serveur).
 */
export const CalloutToolbarPlugin = createToolbarButtonPlugin({
  name: 'insertCallout',
  label: 'Encadré',
  onExecute: (editor) => {
    const viewFragment = editor.data.processor.toView(
      '<div class="cms-callout cms-callout--info" data-cms-callout="info"><p>Encadré éditorial…</p></div>',
    );
    const modelFragment = editor.data.toModel(viewFragment);
    editor.model.insertContent(modelFragment);
  },
});

/** Props du composant React `<CkEditorField />`. */
export interface CkEditorFieldProps {
  /** Valeur HTML courante. */
  readonly value: string;
  /** Callback invoqué à chaque modification dans l'éditeur. */
  readonly onChange: (html: string) => void;
  /** Configuration `FieldDefinition.settings` (profil, boutons activés/désactivés, tableaux). */
  readonly settings?: RichTextFieldSettings;
  /** Registre d'extensions CKEditor (par défaut : extensions officielles). */
  readonly extensionRegistry?: RichTextExtensionRegistry;
  /** Plugins CKEditor 5 supplémentaires enregistrés par le développeur du site. */
  readonly extraPlugins?: readonly PluginConstructor<Editor>[];
  /** Désactive l'édition si `true`. */
  readonly disabled?: boolean;
}

/**
 * Composant React d'édition Texte Riche basé sur **CKEditor 5** (`#25` `[M2-05]`).
 *
 * Configure dynamiquement les boutons actifs, les options avancées de tableaux et
 * les extensions développeur en parfaite synchronisation avec `RichTextServerValidator`.
 */
export function CkEditorField({
  value,
  onChange,
  settings = {},
  extensionRegistry,
  extraPlugins = [],
  disabled = false,
}: CkEditorFieldProps): ReactElement {
  const config = useMemo<EditorConfig>(() => {
    const registry = extensionRegistry ?? createDefaultRichTextExtensionRegistry();
    const toolbarItems = resolveEffectiveToolbar(settings, registry);
    const extensionConfig = buildMergedCkEditorExtensionConfig(settings, registry);

    return {
      licenseKey: 'GPL',
      plugins: [
        Essentials,
        Paragraph,
        Heading,
        Bold,
        Italic,
        Underline,
        Link,
        List,
        BlockQuote,
        Table,
        TableToolbar,
        TableProperties,
        TableCellProperties,
        Undo,
        CalloutToolbarPlugin,
        ...extraPlugins,
      ],
      toolbar: {
        items: toolbarItems,
      },
      table: {
        contentToolbar: [
          'tableColumn',
          'tableRow',
          'mergeTableCells',
          'tableProperties',
          'tableCellProperties',
        ],
      },
      ...extensionConfig,
    };
  }, [settings, extensionRegistry, extraPlugins]);

  return (
    <div data-cms-editor="ckeditor5">
      <CKEditor
        editor={ClassicEditor}
        config={config}
        data={value}
        disabled={disabled}
        onChange={(_event, editor) => {
          onChange(editor.getData());
        }}
      />
    </div>
  );
}
