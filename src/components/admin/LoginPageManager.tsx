import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Monitor, RotateCcw, Save, Smartphone, Trash2, Undo2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { LoginScreen } from '../LoginModal';
import type { LoginPageSettings } from '../../types';
import { DEFAULT_LOGIN_PAGE, LOGIN_LIMITS, contrastRatio, sanitizeLoginPage, upgradeLoginPage, LOGIN_LAYOUT_VERSION } from '../../utils/loginPage';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_LOGO_EDGE = 512;

const readFile = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('This image could not be opened.'));
    image.src = src;
  });

/** Shrinks photos and PNGs so the saved page stays light; SVG files are kept as they are. */
const prepareLogo = async (file: File, maxEdge: number = MAX_LOGO_EDGE, maxChars: number = LOGIN_LIMITS.logoUrl): Promise<string> => {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'].includes(file.type)) {
    throw new Error('Choose a PNG, JPG, WebP, GIF or SVG image.');
  }
  if (file.size > MAX_UPLOAD_BYTES) throw new Error('This image is larger than 5 MB. Choose a smaller one.');
  const original = await readFile(file);
  if (file.type === 'image/svg+xml') {
    if (original.length > 200_000) throw new Error('This SVG is too large. Use a file under 150 KB.');
    return original;
  }
  const image = await loadImage(original);
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot resize images.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const [type, quality] of [['image/png', undefined], ['image/webp', 0.85], ['image/webp', 0.6], ['image/webp', 0.4]] as const) {
    const result = canvas.toDataURL(type, quality);
    if (result.startsWith(`data:${type}`) && result.length <= maxChars) return result;
  }
  throw new Error('This image is still too large after resizing. Try a simpler logo.');
};

interface ChoiceProps<T extends string> {
  legend: string;
  name: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}

function Choice<T extends string>({ legend, name, value, options, onChange, disabled }: ChoiceProps<T>) {
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-1.5 text-sm font-semibold text-slate-700">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(option => (
          <label
            key={option.value}
            className={`relative flex min-h-10 cursor-pointer items-center rounded-lg border px-3.5 text-sm font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--brand-primary,#0056A6)] ${
              value === option.value ? 'border-[var(--brand-primary,#0056A6)] bg-[var(--choice-selected-bg,#EAF3FC)] text-[var(--brand-accent,#003366)]' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
          >
            <input type="radio" className="sr-only" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const Switch: React.FC<{ id: string; label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }> = ({ id, label, hint, checked, onChange }) => (
  <label htmlFor={id} className="flex cursor-pointer items-start gap-3">
    <input id={id} type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} className="mt-1 h-5 w-5 shrink-0 rounded border-slate-300 accent-[var(--brand-primary,#0056A6)]" />
    <span className="min-w-0">
      <span className="block text-sm font-semibold text-slate-800">{label}</span>
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </span>
  </label>
);

const Card: React.FC<{ title: string; description?: string; children: React.ReactNode }> = ({ title, description, children }) => (
  <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
    <h3 className="text-base font-bold text-slate-900">{title}</h3>
    {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
    <div className="mt-4 space-y-4">{children}</div>
  </section>
);

const TextField: React.FC<{ id: string; label: string; value: string; max: number; multiline?: boolean; onChange: (value: string) => void }> = ({ id, label, value, max, multiline, onChange }) => {
  const shared = {
    id,
    value,
    maxLength: max,
    onChange: (event: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => onChange(event.target.value),
    className: 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-[var(--brand-primary,#0056A6)] focus:ring-2 focus:ring-[var(--brand-primary,#0056A6)]/20',
  };
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-sm font-semibold text-slate-700">{label}</label>
        <span className="text-xs text-slate-500" aria-hidden="true">{value.length}/{max}</span>
      </div>
      {multiline ? <textarea rows={3} {...shared} /> : <input type="text" {...shared} />}
    </div>
  );
};

const ColorField: React.FC<{ id: string; label: string; value: string; onChange: (value: string) => void }> = ({ id, label, value, onChange }) => (
  <div>
    <label htmlFor={`${id}-hex`} className="mb-1 block text-sm font-semibold text-slate-700">{label}</label>
    <div className="flex items-center gap-2">
      <input id={id} type="color" aria-label={`${label} picker`} value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} onChange={event => onChange(event.target.value)} className="no-min-tap h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-slate-300 bg-white p-1" />
      <input
        id={`${id}-hex`}
        type="text"
        value={value}
        maxLength={9}
        onChange={event => onChange(event.target.value)}
        className="w-28 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm uppercase text-slate-900 outline-none focus:border-[var(--brand-primary,#0056A6)] focus:ring-2 focus:ring-[var(--brand-primary,#0056A6)]/20"
      />
    </div>
  </div>
);

type PreviewMode = 'desktop' | 'phone';
const FRAMES: Record<PreviewMode, { width: number; height: number }> = { desktop: { width: 1100, height: 700 }, phone: { width: 390, height: 780 } };

const Preview: React.FC<{ settings: LoginPageSettings }> = ({ settings }) => {
  const [mode, setMode] = useState<PreviewMode>('desktop');
  const holder = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(600);
  useEffect(() => {
    const node = holder.current;
    if (!node) return;
    const update = () => setAvailable(node.clientWidth || 600);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const frame = FRAMES[mode];
  const scale = Math.min(1, available / frame.width);
  return (
    <section aria-label="Live preview" className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-slate-900">Live preview</h3>
          <p className="text-xs text-slate-500">Shows your unsaved changes.</p>
        </div>
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Preview size">
          {([['desktop', 'Computer', Monitor], ['phone', 'Phone', Smartphone]] as const).map(([key, label, Icon]) => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)} className={`no-min-tap flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold ${mode === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
              <Icon className="h-4 w-4" aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      </div>
      <div ref={holder} className="overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
        <div style={{ height: frame.height * scale, width: frame.width * scale, margin: '0 auto' }}>
          <div
            data-testid="login-preview-frame"
            style={{ width: frame.width, height: frame.height, transform: `scale(${scale})`, transformOrigin: 'top left', overflow: 'hidden', ['--login-min-h' as string]: `${frame.height}px` }}
          >
            <LoginScreen settings={settings} preview />
          </div>
        </div>
      </div>
    </section>
  );
};

export const LoginPageManager: React.FC = () => {
  const { theme, updateTheme, addToast, role } = useApp();
  const saved = useMemo(() => sanitizeLoginPage(upgradeLoginPage(theme.loginPage)), [theme.loginPage]);
  const [draft, setDraft] = useState<LoginPageSettings>(saved);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const panelFileInput = useRef<HTMLInputElement>(null);
  const [isUploadingPanel, setIsUploadingPanel] = useState(false);

  const previewSettings = useMemo(() => sanitizeLoginPage(draft), [draft]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  // Pick up changes saved elsewhere (another device) only when there is nothing unsaved here.
  useEffect(() => {
    if (!dirtyRef.current) setDraft(saved);
  }, [saved]);

  const set = <K extends keyof LoginPageSettings>(key: K, value: LoginPageSettings[K]) => setDraft(previous => ({ ...previous, [key]: value }));

  const setFeature = (index: number, value: string) => {
    setDraft(previous => {
      const features = [...previous.features];
      while (features.length <= index) features.push('');
      features[index] = value;
      return { ...previous, features };
    });
  };

  const handlePanelUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setIsUploadingPanel(true);
    try {
      const panelImageUrl = await prepareLogo(file, 1600, LOGIN_LIMITS.panelImageUrl);
      setDraft(previous => ({ ...previous, panelImageUrl, panelImage: 'custom' }));
      addToast({ type: 'info', title: 'Picture ready', description: 'Press Save changes to publish it on the login page.' });
    } catch (error) {
      addToast({ type: 'error', title: 'Picture not added', description: error instanceof Error ? error.message : 'The image could not be used.' });
    } finally {
      setIsUploadingPanel(false);
    }
  };

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setIsUploading(true);
    try {
      const logoUrl = await prepareLogo(file);
      setDraft(previous => ({ ...previous, logoUrl, logoSource: 'custom' }));
      addToast({ type: 'info', title: 'Logo ready', description: 'Press Save changes to publish it on the login page.' });
    } catch (error) {
      addToast({ type: 'error', title: 'Logo not added', description: error instanceof Error ? error.message : 'The image could not be used.' });
    } finally {
      setIsUploading(false);
    }
  };

  const handleSave = async () => {
    setIsSaving(true);
    const clean = sanitizeLoginPage({ ...draft, layoutVersion: LOGIN_LAYOUT_VERSION });
    const ok = await updateTheme({ loginPage: clean }, false);
    if (ok) {
      setDraft(clean);
      addToast({ type: 'success', title: 'Login page saved', description: 'Visitors now see the new sign-in page.' });
    }
    setIsSaving(false);
  };

  const handleReset = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    setDraft(DEFAULT_LOGIN_PAGE);
    setConfirmReset(false);
    addToast({ type: 'info', title: 'Default login page loaded', description: 'Press Save changes to publish it.' });
  };

  if (role !== 'admin') return null;

  const featureValues = [0, 1, 2].map(index => draft.features[index] ?? '');
  const showColors = !draft.useThemeColors;
  const ratio = contrastRatio(draft.textColor, draft.backgroundColor);
  const ratio2 = contrastRatio(draft.textColor, draft.backgroundColor2);
  const lowContrast = showColors && Math.min(draft.backgroundStyle === 'gradient' ? ratio2 : 21, ratio) < 4.5;
  const centered = draft.layout === 'centered';

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Login page</h2>
          <p className="mt-0.5 max-w-2xl text-sm text-slate-600">Change the logo, its position, the layout, wording and colors of the page administrators sign in on.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Login page actions">
          <button type="button" onClick={() => { setDraft(saved); setConfirmReset(false); }} disabled={!dirty || isSaving} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
            <Undo2 className="h-4 w-4" aria-hidden="true" /> Discard changes
          </button>
          <button type="button" onClick={handleSave} disabled={!dirty || isSaving} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[var(--brand-primary,#0056A6)] px-4 text-sm font-bold text-white hover:bg-[var(--brand-accent,#003366)] disabled:cursor-not-allowed disabled:opacity-50">
            <Save className="h-4 w-4" aria-hidden="true" /> {isSaving ? 'Saving...' : 'Save changes'}
          </button>
        </div>
      </div>

      {dirty && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">You have unsaved changes. Visitors will not see them until you press Save changes.</p>}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] xl:items-start">
        <div className="order-2 min-w-0 space-y-5 xl:order-1">
          <Card title="Panel picture" description="A picture that fills the colored panel (computer and tablet screens, split layout).">
            <Choice legend="Which picture?" name="panelImage" value={draft.panelImage} onChange={value => set('panelImage', value)} disabled={centered} options={[{ value: 'mascots', label: 'SLSU mascots' }, { value: 'custom', label: 'My own picture' }, { value: 'none', label: 'No picture' }]} />
            <div className="flex flex-wrap items-center gap-3">
              <input ref={panelFileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" onChange={handlePanelUpload} className="sr-only" aria-label="Upload panel picture" />
              <button type="button" onClick={() => panelFileInput.current?.click()} disabled={isUploadingPanel || centered} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60">
                <ImagePlus className="h-4 w-4" aria-hidden="true" /> {isUploadingPanel ? 'Preparing...' : draft.panelImageUrl ? 'Replace picture' : 'Upload picture'}
              </button>
              {draft.panelImageUrl && (
                <button type="button" onClick={() => setDraft(previous => ({ ...previous, panelImageUrl: '', panelImage: previous.panelImage === 'custom' ? 'mascots' : previous.panelImage }))} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50">
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Remove uploaded picture
                </button>
              )}
              <p className="w-full text-xs text-slate-500">PNG, JPG or WebP up to 5 MB. It spans the full width of the colored panel along the bottom and fades into the panel color, so a wide picture with a plain dark background looks best.</p>
            </div>
          </Card>
          <Card title="Logo" description="Use the university seal or upload your own logo.">
            <Choice legend="Which logo?" name="logoSource" value={draft.logoSource} onChange={value => set('logoSource', value)} options={[{ value: 'university', label: 'University seal' }, { value: 'custom', label: 'My own logo' }]} />
            <div className="flex flex-wrap items-center gap-3">
              <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" onChange={handleUpload} className="sr-only" aria-label="Upload logo image" />
              <button type="button" onClick={() => fileInput.current?.click()} disabled={isUploading} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">
                <ImagePlus className="h-4 w-4" aria-hidden="true" /> {isUploading ? 'Preparing...' : draft.logoUrl ? 'Replace logo' : 'Upload logo'}
              </button>
              {draft.logoUrl && (
                <button type="button" onClick={() => setDraft(previous => ({ ...previous, logoUrl: '', logoSource: 'university' }))} className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50">
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Remove uploaded logo
                </button>
              )}
              <p className="w-full text-xs text-slate-500">PNG, JPG, WebP, GIF or SVG up to 5 MB. Large pictures are resized automatically. A square logo with a transparent background looks best.</p>
            </div>
            <Choice legend="Where is the logo shown?" name="logoPlacement" value={draft.logoPlacement} onChange={value => set('logoPlacement', value)} disabled={centered} options={[{ value: 'panel', label: 'In the colored panel' }, { value: 'form', label: 'Above the sign-in form' }]} />
            <Choice legend="Logo position" name="logoAlign" value={draft.logoAlign} onChange={value => set('logoAlign', value)} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} />
            <Choice legend="Logo size" name="logoSize" value={draft.logoSize} onChange={value => set('logoSize', value)} options={[{ value: 'sm', label: 'Small' }, { value: 'md', label: 'Medium' }, { value: 'lg', label: 'Large' }, { value: 'xl', label: 'Extra large' }]} />
            <Choice legend="Logo shape" name="logoShape" value={draft.logoShape} onChange={value => set('logoShape', value)} options={[{ value: 'none', label: 'Original' }, { value: 'rounded', label: 'Rounded' }, { value: 'circle', label: 'Circle' }]} />
            <Switch id="login-logo-tile" label="White background behind the logo" hint="Helps a logo stay readable on dark colors." checked={draft.logoTile} onChange={value => set('logoTile', value)} />
          </Card>

          <Card title="Layout">
            <Choice legend="Page layout" name="layout" value={draft.layout} onChange={value => set('layout', value)} options={[{ value: 'split', label: 'Split: panel and form' }, { value: 'centered', label: 'Centered form' }]} />
            <Choice legend="Colored panel side" name="panelSide" value={draft.panelSide} onChange={value => set('panelSide', value)} disabled={centered} options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]} />
            {centered && <p className="text-xs text-slate-500">The panel position and logo location only apply to the split layout.</p>}
          </Card>

          <Card title="Wording" description="The headline and form title are required. Leave the other lines empty to hide them.">
            <TextField id="login-org" label="Organization name (next to the logo)" value={draft.orgName} max={LOGIN_LIMITS.orgName} onChange={value => set('orgName', value)} />
            <TextField id="login-headline" label="Headline" value={draft.headline} max={LOGIN_LIMITS.headline} onChange={value => set('headline', value)} />
            <TextField id="login-description" label="Description under the headline" value={draft.description} max={LOGIN_LIMITS.description} multiline onChange={value => set('description', value)} />
            {featureValues.map((value, index) => (
              <TextField key={index} id={`login-feature-${index}`} label={`Highlight ${index + 1}`} value={value} max={LOGIN_LIMITS.feature} onChange={next => setFeature(index, next)} />
            ))}
            <TextField id="login-title" label="Form title" value={draft.formTitle} max={LOGIN_LIMITS.formTitle} onChange={value => set('formTitle', value)} />
            <TextField id="login-subtitle" label="Form subtitle" value={draft.formSubtitle} max={LOGIN_LIMITS.formSubtitle} multiline onChange={value => set('formSubtitle', value)} />
            <TextField id="login-footer" label="Small note at the bottom" value={draft.footerNote} max={LOGIN_LIMITS.footerNote} onChange={value => set('footerNote', value)} />
          </Card>

          <Card title="Colors">
            <Switch id="login-use-theme" label="Use the website colors" hint="Follows the colors chosen in Appearance & Typography." checked={draft.useThemeColors} onChange={value => set('useThemeColors', value)} />
            <Choice legend="Background style" name="backgroundStyle" value={draft.backgroundStyle} onChange={value => set('backgroundStyle', value)} options={[{ value: 'gradient', label: 'Gradient' }, { value: 'solid', label: 'Solid' }]} />
            {showColors && (
              <div className="grid gap-4 sm:grid-cols-3">
                <ColorField id="login-bg1" label={draft.backgroundStyle === 'gradient' ? 'Start color' : 'Background'} value={draft.backgroundColor} onChange={value => set('backgroundColor', value)} />
                {draft.backgroundStyle === 'gradient' && <ColorField id="login-bg2" label="End color" value={draft.backgroundColor2} onChange={value => set('backgroundColor2', value)} />}
                <ColorField id="login-text" label="Text color" value={draft.textColor} onChange={value => set('textColor', value)} />
              </div>
            )}
            {showColors && (
              <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${lowContrast ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
                {lowContrast ? `Text is hard to read on this background (contrast ${Math.min(ratio, ratio2).toFixed(1)}:1). Aim for at least 4.5:1.` : `Text is easy to read (contrast ${Math.min(ratio, draft.backgroundStyle === 'gradient' ? ratio2 : ratio).toFixed(1)}:1).`}
              </p>
            )}
          </Card>

          <Card title="What to show">
            <Switch id="login-google" label="“Continue with Google” button" hint="Email and password sign-in always stays available." checked={draft.showGoogleButton} onChange={value => set('showGoogleButton', value)} />
            <Switch id="login-public-link" label="Link to public evaluation forms" checked={draft.showPublicFormsLink} onChange={value => set('showPublicFormsLink', value)} />
            <Switch id="login-status" label="Database status badge" checked={draft.showStatus} onChange={value => set('showStatus', value)} />
          </Card>

          <div className="flex flex-wrap items-center gap-3 pb-4">
            <button type="button" onClick={handleReset} className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-3.5 text-sm font-semibold ${confirmReset ? 'border-rose-300 bg-rose-50 text-rose-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}>
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> {confirmReset ? 'Click again to load the default design' : 'Reset to default design'}
            </button>
            {confirmReset && <button type="button" onClick={() => setConfirmReset(false)} className="min-h-10 rounded-lg px-3 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>}
          </div>
        </div>

        <div className="order-1 min-w-0 xl:order-2 xl:sticky xl:top-32">
          <Preview settings={previewSettings} />
        </div>
      </div>
    </div>
  );
};
