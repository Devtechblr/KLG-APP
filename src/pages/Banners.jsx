// Banners page: offer banners shown at the top of the customer menu. Same
// data as the admin website's Banners page; the photo is sent as a base64
// data URL.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Image as ImageIcon, ImagePlus, Plus, Trash2, X } from 'lucide-react';
import PageHeader from '../components/mobile/PageHeader';
import BottomSheet from '../components/mobile/BottomSheet';
import EmptyState from '../components/mobile/EmptyState';
import { apiService } from '../services/api/apiService';
import { useUi } from '../context/DataContext';
import { fileToBannerDataUrl } from '../utils/bannerImage';
import '../styles/banners.css';

const bannerError = (e, fallback) => (e?.status === 403
  ? 'Your login cannot change banners. Ask an Admin or Super Admin.'
  : e?.message || fallback);

const BLANK = { title: '', image: '', linkCategory: '', isActive: true };

function BannerForm({ categories, onSaved, onCancel }) {
  const { toast } = useUi();
  const [f, setF] = useState(BLANK);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  const pick = async (file) => {
    if (!file) return;
    try {
      const image = await fileToBannerDataUrl(file);
      setF((x) => ({ ...x, image }));
      setError('');
    } catch (e) {
      setError(e.message);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!f.image) { setError('Choose a banner photo first.'); return; }
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await apiService.actions.createBanner({ ...f, title: f.title.trim() });
      toast('Banner added. Customers will see it on the menu.');
      onSaved();
    } catch (err) {
      setError(bannerError(err, 'Could not save the banner.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="form" onSubmit={submit}>
      {f.image ? (
        <div className="banner-preview">
          <img src={f.image} alt="Banner preview" />
          <button type="button" className="icon-btn" onClick={() => setF({ ...f, image: '' })} aria-label="Remove photo"><X size={16} /></button>
        </div>
      ) : (
        <button type="button" className="photo-empty banner-pick" onClick={() => fileRef.current?.click()}>
          <ImagePlus size={22} /><span>Choose banner photo</span>
          <small className="muted">Wide photos work best (about 1600 × 500)</small>
        </button>
      )}
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden aria-label="Banner photo" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />

      <label className="field"><span>Title (optional)</span>
        <input value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Weekend special" autoComplete="off" />
      </label>
      <label className="field"><span>Opens category on tap (optional)</span>
        <select value={f.linkCategory} onChange={(e) => setF({ ...f, linkCategory: e.target.value })}>
          <option value="">None</option>
          {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
      </label>
      <label className="switch row">
        <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} />
        <span className="switch-track" />
        <span className="switch-text">Show to customers now</span>
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={saving || !f.image}>{saving ? 'Saving…' : 'Add banner'}</button>
      </div>
    </form>
  );
}

export default function Banners() {
  const { toast, confirm } = useUi();
  const [banners, setBanners] = useState(null);
  const [categories, setCategories] = useState([]);
  const [loadError, setLoadError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      setBanners(await apiService.actions.listBanners());
      setLoadError('');
    } catch (e) {
      setLoadError(bannerError(e, 'Could not load banners.'));
      setBanners((b) => b || []);
    }
  }, []);

  useEffect(() => {
    load();
    apiService.actions.staffMenu().then((d) => setCategories(d.categories || [])).catch(() => {});
  }, [load]);

  const run = async (banner, fn, message) => {
    setBusyId(banner.id);
    try {
      await fn();
      if (message) toast(message);
      await load();
    } catch (e) {
      toast(bannerError(e, 'Could not update the banner.'), 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const move = (index, dir) => {
    const list = [...banners];
    const current = list[index];
    if (!list[index + dir]) return;
    list[index] = list[index + dir];
    list[index + dir] = current;
    return run(current, () => Promise.all(
      list.map((b, i) => (b.displayOrder === i ? null : apiService.actions.updateBanner(b.id, { displayOrder: i })))
    ));
  };

  const remove = async (banner) => {
    const yes = await confirm({
      title: 'Delete this banner?',
      message: 'Customers will stop seeing it. This can’t be undone.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (yes) run(banner, () => apiService.actions.deleteBanner(banner.id), 'Banner deleted.');
  };

  const categoryName = (slug) => categories.find((c) => c.slug === slug)?.name || slug;

  return (
    <div className="page">
      <PageHeader
        title="Banners"
        subtitle="Offers shown at the top of the customer menu"
        actions={<button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={16} /> Add</button>}
      />

      {loadError && <p className="err" role="alert">{loadError}</p>}

      {banners === null ? (
        <p className="muted small">Loading banners…</p>
      ) : banners.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={ImageIcon}
            title="No banners yet"
            text="Add a banner to show offers at the top of the customer menu."
            action={<button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}><Plus size={16} /> Add banner</button>}
          />
        </div>
      ) : (
        <div className="banner-list">
          {banners.map((b, i) => (
            <div key={b.id} className={`card banner-card ${b.isActive ? '' : 'is-hidden'}`}>
              <img src={b.image} alt={b.title || 'Banner'} />
              <div className="banner-card-body">
                <div>
                  <strong>{b.title || 'Untitled banner'}</strong>
                  <p className="muted small">
                    {b.isActive ? 'Showing to customers' : 'Hidden'}
                    {b.linkCategory && ` · Opens ${categoryName(b.linkCategory)}`}
                  </p>
                </div>
                <div className="banner-card-actions">
                  <button className="icon-btn" aria-label="Move up" disabled={i === 0 || !!busyId} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                  <button className="icon-btn" aria-label="Move down" disabled={i === banners.length - 1 || !!busyId} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
                  <button
                    className="btn btn-ghost btn-sm"
                    disabled={busyId === b.id}
                    onClick={() => run(b, () => apiService.actions.updateBanner(b.id, { isActive: !b.isActive }), b.isActive ? 'Banner hidden.' : 'Banner is live.')}
                  >
                    {b.isActive ? <><EyeOff size={15} /> Hide</> : <><Eye size={15} /> Show</>}
                  </button>
                  <button className="icon-btn banner-delete" aria-label="Delete banner" disabled={busyId === b.id} onClick={() => remove(b)}><Trash2 size={16} /></button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <BottomSheet open={adding} onClose={() => setAdding(false)} title="Add banner" tall>
        {adding && (
          <BannerForm
            categories={categories}
            onCancel={() => setAdding(false)}
            onSaved={() => { setAdding(false); load(); }}
          />
        )}
      </BottomSheet>
    </div>
  );
}
