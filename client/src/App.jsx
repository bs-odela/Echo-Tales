import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AudioLines, Bell, Compass, Headphones, Heart, LogOut, Menu, Play, Plus, Search, Upload, X } from 'lucide-react';
import { io } from 'socket.io-client';
import { API_ORIGIN, api, uploadDrama } from './api.js';

const AuthContext = createContext(null);
const genres = ['Romance', 'Horror', 'Thriller', 'Mystery', 'Fantasy', 'Comedy', 'Drama'];
const coverFallback = 'https://images.unsplash.com/photo-1478737270239-2f02b77fc618?auto=format&fit=crop&w=800&q=80';
const useAuth = () => useContext(AuthContext);
const mediaUrl = (url) => url?.startsWith('/uploads/') ? `${API_ORIGIN}${url}` : url;

function App() {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('echotales-user')); } catch { return null; }
  });
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState([]);
  useEffect(() => {
    if (!user) {
      setUnreadCount(0);
      setNotifications([]);
      return undefined;
    }
    let active = true;
    Promise.all([api('/users/me/notifications'), api('/users/me/notifications/unread-count')]).then(([data, unread]) => {
      if (!active) return;
      setNotifications(data.notifications);
      setUnreadCount(unread.count);
    }).catch((error) => console.error('Unable to load notifications:', error.message));
    const socket = io(API_ORIGIN, { auth: { token: localStorage.getItem('echotales-token') } });
    socket.on('notification', (notification) => {
      setNotifications((current) => [notification, ...current]);
      setUnreadCount((count) => count + (notification.isRead ? 0 : 1));
    });
    return () => {
      active = false;
      socket.disconnect();
    };
  }, [user?.id]);
  const logout = () => {
    localStorage.removeItem('echotales-token');
    localStorage.removeItem('echotales-user');
    setUser(null);
  };
  return <AuthContext.Provider value={{ user, setUser, logout, unreadCount, setUnreadCount, notifications, setNotifications }}>
    <Routes>
      <Route element={<Shell />}>
        <Route path="/" element={<Home />} />
        <Route path="/explore" element={<Explore />} />
        <Route path="/drama/:id" element={<DramaPage />} />
        <Route path="/login" element={<AuthPage />} />
        <Route path="/signup" element={<AuthPage signup />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/creator/*" element={<Guard role="creator"><CreatorDashboard /></Guard>} />
        <Route path="/listener/*" element={<Guard role="listener"><ListenerHome /></Guard>} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  </AuthContext.Provider>;
}

function Guard({ role, children }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== role) return <Navigate to={user.role === 'creator' ? '/creator/dashboard' : '/listener/home'} replace />;
  return children;
}

function Shell() {
  const { user, logout, unreadCount } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  return <>
    <header className="topbar">
      <Link to="/" className="brand"><span className="brand-icon"><AudioLines size={21}/></span>EchoTales</Link>
      <button className="icon-btn mobile-menu" onClick={() => setMenuOpen(!menuOpen)} aria-label="Toggle menu">{menuOpen ? <X/> : <Menu/>}</button>
      <nav className={menuOpen ? 'nav-links open' : 'nav-links'}>
        <Link to="/">Home</Link><Link to="/explore">Explore</Link>
        {user ? <>
          <Link to={user.role === 'creator' ? '/creator/dashboard' : '/listener/home'}>My space</Link>
          <Link to={user.role === 'creator' ? '/creator/profile' : '/listener/profile'}>Profile</Link>
          <Link className="notification-nav" to={user.role === 'creator' ? '/creator/notifications' : '/listener/notifications'} aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}><Bell size={17}/>{unreadCount > 0 && <span className="notification-count">{unreadCount > 99 ? '99+' : unreadCount}</span>}</Link>
          <button className="text-button" onClick={logout}><LogOut size={16}/> Sign out</button>
        </> : <><Link to="/login">Log in</Link><Link to="/signup" className="button small">Join EchoTales</Link></>}
      </nav>
    </header>
    <main><Outlet /></main>
    <footer className="footer"><div className="brand"><span className="brand-icon"><AudioLines size={20}/></span>EchoTales</div><span>Stories worth hearing.</span><div><a href="mailto:hello@echotales.example">Contact</a><a href="#about">About</a><a href="#privacy">Privacy</a><a href="#terms">Terms</a></div></footer>
  </>;
}

function ErrorMessage({ children }) {
  return children ? <div className="notice error">{children}</div> : null;
}

function Loading({ label = 'Finding stories for you…' }) {
  return <div className="loading"><span className="spinner"/>{label}</div>;
}

function DramaCard({ drama, compact = false }) {
  const { user } = useAuth();
  const [liked, setLiked] = useState(false);
  const [error, setError] = useState('');
  const like = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    try {
      const result = await api(`/dramas/${drama._id}/like`, { method: 'POST' });
      setLiked(result.liked);
      setError('');
    } catch (reason) { setError(reason.message); }
  };
  return <article className={`drama-card ${compact ? 'compact' : ''}`}>
    <Link to={`/drama/${drama._id}`} className="cover-wrap">
      <img src={mediaUrl(drama.coverImage) || coverFallback} alt="" className="cover"/>
      <span className="play-overlay"><Play size={22} fill="currentColor"/></span>
    </Link>
    <div className="card-copy">
      <div className="card-topline"><span className="eyebrow">{drama.genre}</span>{user?.role !== 'creator' && <button className={`icon-btn like-btn ${liked ? 'liked' : ''}`} onClick={like} title="Like drama"><Heart size={17} fill={liked ? 'currentColor' : 'none'}/></button>}</div>
      <Link to={`/drama/${drama._id}`} className="card-title">{drama.title}</Link>
      <p className="byline">{drama.creatorId?.name || drama.creatorId?.username || 'EchoTales Creator'}</p>
      {!compact && <p className="card-description">{drama.shortDescription}</p>}
      {error && <span className="inline-error">{error}</span>}
      <span className="card-meta"><Headphones size={14}/>{drama.totalPlays || 0} plays</span>
    </div>
  </article>;
}

function DramaGrid({ dramas, compact = false }) {
  if (!dramas?.length) return <div className="empty"><AudioLines size={25}/><h3>No stories here yet</h3><p>Check back soon for something new to hear.</p></div>;
  return <div className="drama-grid">{dramas.map((drama) => <DramaCard key={drama._id} drama={drama} compact={compact}/>)}</div>;
}

function Home() {
  const [dramas, setDramas] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    api('/dramas?limit=8')
      .then((data) => setDramas(data.dramas))
      .catch((reason) => setError(reason.message))
      .finally(() => setLoading(false));
  }, []);
  return <>
    <section className="hero">
      <div className="hero-content">
        <span className="hero-kicker"><span className="pulse-dot"/> A world beyond the ordinary</span>
        <h1>Every story<br/>deserves to be <em>heard.</em></h1>
        <p>Step into stories that stay with you. Discover independent audio dramas, crafted by voices from everywhere.</p>
        <div className="hero-actions"><Link className="button" to="/explore">Explore audio dramas <Compass size={17}/></Link><Link to="/signup" className="button secondary">Share your story</Link></div>
        <div className="hero-footnote"><span><span className="hero-line"/> Original stories, endless worlds</span><span>Listen at your own pace</span></div>
      </div>
      <div className="hero-art"><div className="orb orb-one"/><div className="orb orb-two"/><div className="art-card"><img src={coverFallback} alt="A microphone ready for a story"/><div className="art-card-caption"><span className="eyebrow">THE ECHOTALES COLLECTION</span><b>Press play.<br/>Lose yourself.</b><div className="wave"><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/></div></div></div><div className="floating-note"><AudioLines size={18}/> Stories for every feeling</div></div>
    </section>
    <section className="section content-section">
      <div className="section-heading"><div><span className="eyebrow">A good place to begin</span><h2>Stories in the spotlight</h2><p>Fresh worlds and unforgettable voices, picked for you.</p></div><Link className="arrow-link" to="/explore">Explore all <span>↗</span></Link></div>
      <ErrorMessage>{error}</ErrorMessage>{loading ? <Loading/> : error ? null : <DramaGrid dramas={dramas}/>}
    </section>
    <section className="genre-section"><span className="eyebrow">Pick your atmosphere</span><h2>What are you in the mood for?</h2><div className="genre-list">{genres.map((genre, index) => <Link key={genre} to={`/explore?genre=${genre}`} className={`genre-pill genre-${index}`}>{genre}<span>↗</span></Link>)}</div></section>
    <section className="creator-cta"><div><span className="eyebrow">Your voice belongs here</span><h2>Make something<br/><em>they'll remember.</em></h2><p>Bring your characters, worlds, and wild ideas to an audience ready to listen.</p><Link className="button" to="/signup">Become a creator <Plus size={17}/></Link></div><div className="cta-mark"><AudioLines size={76}/><span>ECHOTALES<br/>ORIGINALS</span></div></section>
  </>;
}

function Explore() {
  const [params, setParams] = useState(() => new URLSearchParams(location.search));
  const [query, setQuery] = useState(params.get('q') || '');
  const [genre, setGenre] = useState(params.get('genre') || '');
  const [sort, setSort] = useState('latest');
  const [data, setData] = useState({ dramas: [], pages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    setLoading(true);
    const search = new URLSearchParams({ q: query, sort, page: String(page) });
    if (genre) search.set('genre', genre);
    api(`/dramas?${search}`).then(setData).catch((reason) => setError(reason.message)).finally(() => setLoading(false));
  }, [query, genre, sort, page]);
  return <section className="section explore-page">
    <div className="page-intro"><span className="eyebrow">Find your next favorite</span><h1>Explore <em>the unseen.</em></h1><p>Independent voices. Immersive worlds. Your next obsession is one play away.</p></div>
    <div className="search-bar"><Search size={20}/><input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Search titles, creators, genres or tags"/>{query && <button className="icon-btn" onClick={() => setQuery('')} aria-label="Clear search"><X size={17}/></button>}</div>
    <div className="filter-row"><div className="filter-chips"><button className={!genre ? 'filter-chip active' : 'filter-chip'} onClick={() => setGenre('')}>All stories</button>{genres.map((item) => <button key={item} className={genre === item ? 'filter-chip active' : 'filter-chip'} onClick={() => setGenre(genre === item ? '' : item)}>{item}</button>)}</div><select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Sort stories"><option value="latest">Latest</option><option value="popular">Most popular</option></select></div>
    <ErrorMessage>{error}</ErrorMessage>{loading ? <Loading/> : <DramaGrid dramas={data.dramas}/>}
    {data.pages > 1 && <div className="pagination"><button className="button secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {data.pages}</span><button className="button secondary" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button></div>}
  </section>;
}

function AuthPage({ signup = false }) {
  const [role, setRole] = useState('listener');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (signup && form.get('password') !== form.get('confirmPassword')) return setError('Passwords do not match');
    setBusy(true); setError('');
    try {
      const data = await api(`/auth/${signup ? 'register' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify(signup ? {
          name: form.get('name'), username: form.get('username'), email: form.get('email'),
          password: form.get('password'), role
        } : { credential: form.get('credential'), password: form.get('password') })
      });
      localStorage.setItem('echotales-token', data.token);
      localStorage.setItem('echotales-user', JSON.stringify(data.user));
      setUser(data.user);
      navigate(data.user.role === 'creator' ? '/creator/dashboard' : '/listener/home');
    } catch (reason) { setError(reason.message); } finally { setBusy(false); }
  };
  return <section className="auth-page"><div className="auth-art"><span className="eyebrow">WELCOME TO ECHOTALES</span><h1>Stories that<br/><em>find you.</em></h1><p>Put on your headphones. Leave the ordinary behind.</p><div className="auth-wave"><div className="wave"><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/><i/></div></div></div><div className="auth-panel"><span className="eyebrow">{signup ? 'START YOUR JOURNEY' : 'GOOD TO HAVE YOU BACK'}</span><h2>{signup ? 'Join the story.' : 'Welcome back.'}</h2><p>{signup ? 'Create your EchoTales account.' : 'Log in to pick up where you left off.'}</p>
    {signup && <div className="role-picker"><button type="button" className={role === 'listener' ? 'role-option selected' : 'role-option'} onClick={() => setRole('listener')}><Headphones size={18}/><span>Listener<small>Discover stories</small></span></button><button type="button" className={role === 'creator' ? 'role-option selected' : 'role-option'} onClick={() => setRole('creator')}><AudioLines size={18}/><span>Director<small>Publish your work</small></span></button></div>}
    <form className="form" onSubmit={submit}>{signup && <><label>Full name<input name="name" required maxLength="80" autoComplete="name" placeholder="How should we call you?"/></label><label>Username<input name="username" required minLength="3" maxLength="30" pattern="[A-Za-z0-9_]+" autoComplete="username" placeholder="Your unique handle"/></label><label>Email address<input name="email" type="email" required autoComplete="email" placeholder="you@example.com"/></label></>}{!signup && <label>Email or username<input name="credential" required autoComplete="username" placeholder="Enter your email or username"/></label>}<label>Password<input name="password" type="password" required minLength={signup ? 8 : undefined} maxLength="72" autoComplete={signup ? 'new-password' : 'current-password'} placeholder={signup ? 'At least 8 characters' : 'Your password'}/></label>{signup && <label>Confirm password<input name="confirmPassword" type="password" required maxLength="72" autoComplete="new-password" placeholder="Type your password again"/></label>}
      {!signup && <div className="forgot-text"><Link to="/forgot-password">Forgot your password?</Link></div>}<ErrorMessage>{error}</ErrorMessage><button className="button full" disabled={busy}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'} <span>↗</span></button></form>
    <div className="auth-switch">{signup ? 'Already part of the audience?' : 'New to EchoTales?'} <Link to={signup ? '/login' : '/signup'}>{signup ? 'Log in' : 'Create an account'}</Link></div></div></section>;
}

function ForgotPasswordPage() {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const data = await api('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: form.get('email') })
      });
      setMessage(data.message);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  };
  return <section className="auth-page reset-page"><div className="auth-art"><span className="eyebrow">ACCOUNT RECOVERY</span><h1>Find your way<br/><em>back in.</em></h1><p>We’ll email you a secure, time-limited password reset link.</p></div><div className="auth-panel"><span className="eyebrow">FORGOT PASSWORD</span><h2>Reset your password.</h2><p>Enter the email address on your EchoTales account.</p><form className="form" onSubmit={submit}><label>Email address<input name="email" type="email" required maxLength="254" autoComplete="email" placeholder="you@example.com"/></label><ErrorMessage>{error}</ErrorMessage>{message && <div className="notice success">{message}</div>}<button className="button full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button></form><div className="auth-switch"><Link to="/login">Back to log in</Link></div></div></section>;
}

function ResetPasswordPage() {
  const location = useLocation();
  const token = new URLSearchParams(location.search).get('token') || '';
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') || '');
    if (password !== form.get('confirmPassword')) return setError('Passwords do not match');
    setBusy(true);
    setError('');
    try {
      const data = await api('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password })
      });
      setMessage(data.message);
    } catch (reason) { setError(reason.message); }
    finally { setBusy(false); }
  };
  return <section className="auth-page reset-page"><div className="auth-art"><span className="eyebrow">ACCOUNT RECOVERY</span><h1>A fresh start<br/><em>awaits.</em></h1><p>Choose a new password you haven’t used on EchoTales before.</p></div><div className="auth-panel"><span className="eyebrow">CHOOSE A NEW PASSWORD</span><h2>Make it yours.</h2>{message ? <><div className="notice success">{message}</div><Link className="button full" to="/login">Continue to log in</Link></> : !token ? <><ErrorMessage>A password reset token is missing. Request a new reset link.</ErrorMessage><Link className="button full" to="/forgot-password">Request reset link</Link></> : <form className="form" onSubmit={submit}><label>New password<input name="password" type="password" required minLength="8" maxLength="72" autoComplete="new-password" placeholder="At least 8 characters"/></label><label>Confirm new password<input name="confirmPassword" type="password" required minLength="8" maxLength="72" autoComplete="new-password" placeholder="Enter it again"/></label><ErrorMessage>{error}</ErrorMessage><button className="button full" disabled={busy}>{busy ? 'Updating…' : 'Reset password'}</button></form>}</div></section>;
}

function DramaPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [result, setResult] = useState(null);
  const [comments, setComments] = useState([]);
  const [error, setError] = useState('');
  const [commentText, setCommentText] = useState('');
  const [editingComment, setEditingComment] = useState('');
  const [editedText, setEditedText] = useState('');
  const [progress, setProgress] = useState(0);
  const [audioRef, setAudioRef] = useState(null);
  const [resumePosition, setResumePosition] = useState(0);
  const playRecorded = useRef(false);
  const lastProgressSave = useRef(0);
  useEffect(() => {
    Promise.all([api(`/dramas/${id}`), api(`/dramas/${id}/comments`)]).then(([dramaData, commentData]) => { setResult(dramaData); setComments(commentData.comments); })
      .catch((reason) => setError(reason.message));
  }, [id]);
  useEffect(() => {
    playRecorded.current = false;
    lastProgressSave.current = 0;
    setResumePosition(0);
    if (user) api('/users/me/library').then((data) => {
      const history = data.history.find((item) => item._id === id && !item.completed);
      if (history?.currentPosition > 5) setResumePosition(history.currentPosition);
    }).catch((reason) => setError(reason.message));
  }, [id, user?.id]);
  useEffect(() => {
    if (!audioRef || !resumePosition) return undefined;
    const resume = () => { audioRef.currentTime = resumePosition; };
    if (audioRef.readyState >= 1) resume();
    else audioRef.addEventListener('loadedmetadata', resume, { once: true });
    return () => audioRef.removeEventListener('loadedmetadata', resume);
  }, [audioRef, resumePosition]);
  const drama = result?.drama;
  const updateLike = async () => {
    try { const data = await api(`/dramas/${id}/like`, { method: 'POST' }); setResult({ ...result, liked: data.liked, likes: data.likes }); }
    catch (reason) { setError(reason.message); }
  };
  const submitComment = async (event) => {
    event.preventDefault();
    try {
      const data = await api(`/dramas/${id}/comments`, { method: 'POST', body: JSON.stringify({ text: commentText }) });
      setComments([data.comment, ...comments]); setCommentText('');
      setResult({ ...result, comments: result.comments + 1 });
    } catch (reason) { setError(reason.message); }
  };
  const saveComment = async (event, commentId) => {
    event.preventDefault();
    try {
      const data = await api(`/dramas/comments/${commentId}`, { method: 'PATCH', body: JSON.stringify({ text: editedText }) });
      setComments(comments.map((comment) => comment._id === commentId ? data.comment : comment));
      setEditingComment('');
      setEditedText('');
    } catch (reason) { setError(reason.message); }
  };
  const deleteComment = async (commentId) => {
    if (!window.confirm('Delete your comment?')) return;
    try {
      await api(`/dramas/comments/${commentId}`, { method: 'DELETE' });
      setComments(comments.filter((comment) => comment._id !== commentId));
      setResult({ ...result, comments: Math.max(0, result.comments - 1) });
    } catch (reason) { setError(reason.message); }
  };
  if (!drama && !error) return <Loading/>;
  if (error && !drama) return <section className="section"><ErrorMessage>{error}</ErrorMessage></section>;
  const recordPlay = () => {
    if (!playRecorded.current && user?.role === 'listener') {
      playRecorded.current = true;
      api(`/dramas/${id}/play`, { method: 'POST', body: JSON.stringify({}) }).catch((reason) => setError(reason.message));
    }
  };
  const recordProgress = (completed = false) => {
    if (audioRef?.currentTime && user?.role === 'listener') api(`/dramas/${id}/progress`, { method: 'PATCH', body: JSON.stringify({ currentPosition: audioRef.currentTime, completed }) }).catch((reason) => setError(reason.message));
  };
  return <section className="section listening-page">
    <div className="listening-hero"><img className="listening-cover" src={mediaUrl(drama.coverImage) || coverFallback} alt=""/><div className="listening-copy"><span className="eyebrow">{drama.genre} · {drama.language}</span><h1>{drama.title}</h1><p className="listening-creator">A story by {drama.creatorId?.name || drama.creatorId?.username}</p><p>{drama.description || drama.shortDescription}</p><div className="drama-tags">{(drama.tags || []).map((tag) => <span key={tag}>#{tag}</span>)}</div><div className="listening-actions">{user?.role === 'creator' ? <span>{result?.likes || 0} likes</span> : <button className={result?.liked ? 'button liked' : 'button'} onClick={updateLike}><Heart size={17} fill={result?.liked ? 'currentColor' : 'none'}/> {result?.likes || 0} likes</button>}<button className="button secondary" onClick={() => navigator.clipboard?.writeText(location.href)}>Share ↗</button><span><Headphones size={15}/> {drama.totalPlays} plays</span></div></div></div>
    <div className="audio-player"><div className="player-title"><span className="eyebrow">NOW PLAYING</span><b>{drama.title}</b></div><audio ref={setAudioRef} src={mediaUrl(drama.audioUrl)} controls onPlay={recordPlay} onPause={() => recordProgress(audioRef?.duration > 0 && audioRef.currentTime / audioRef.duration > 0.95)} onTimeUpdate={(event) => { const audio = event.currentTarget; setProgress(audio.duration ? audio.currentTime / audio.duration : 0); if (user?.role === 'listener' && audio.currentTime - lastProgressSave.current >= 15) { lastProgressSave.current = audio.currentTime; recordProgress(); } }} onEnded={() => recordProgress(true)}/><div className="progress-track"><span style={{ width: `${progress * 100}%` }}/></div><div className="player-extra"><button className="icon-btn" onClick={() => { if (audioRef) audioRef.currentTime = Math.max(0, audioRef.currentTime - 15); }}>↶ 15</button><button className="icon-btn" onClick={() => { if (audioRef) audioRef.currentTime += 15; }}>15 ↷</button><label>Speed <select onChange={(event) => { if (audioRef) audioRef.playbackRate = Number(event.target.value); }}><option>1</option><option>0.75</option><option>1.25</option><option>1.5</option><option>2</option></select></label></div></div>
    {result?.episodes?.length > 1 && <section className="section episode-list"><div className="section-heading"><div><span className="eyebrow">THE SERIES</span><h2>{drama.seriesId}</h2></div></div><div className="manage-list">{result.episodes.map((episode) => <Link className="manage-card" key={episode._id} to={`/drama/${episode._id}`} aria-current={episode._id === drama._id ? 'page' : undefined}><div className="manage-info"><span className="status-badge">Episode {episode.episodeNumber || '—'}</span><h3>{episode.title}</h3><span>{episode.shortDescription}</span></div><Play size={18}/></Link>)}</div></section>}
    <div className="comments-area"><div className="section-heading"><div><span className="eyebrow">LISTENERS' CORNER</span><h2>Words after the story <small>{result?.comments || 0}</small></h2></div></div>{user?.role === 'listener' ? <form className="comment-form" onSubmit={submitComment}><textarea value={commentText} onChange={(event) => setCommentText(event.target.value)} maxLength="2000" placeholder="What stayed with you?" required/><button className="button" disabled={!commentText.trim()}>Post comment</button></form> : user?.role === 'creator' ? <p className="muted">Listeners can join the conversation below.</p> : <p className="muted">Log in as a listener to join the conversation.</p>}<ErrorMessage>{error}</ErrorMessage><div className="comment-list">{comments.map((comment) => <article className="comment" key={comment._id}><div className="avatar">{comment.userId?.name?.slice(0, 1) || 'L'}</div><div className="comment-body"><div className="comment-meta"><b>{comment.userId?.name || comment.userId?.username}</b><span>{new Date(comment.createdAt).toLocaleDateString()}</span></div>{editingComment === comment._id ? <form className="edit-comment-form" onSubmit={(event) => saveComment(event, comment._id)}><textarea value={editedText} onChange={(event) => setEditedText(event.target.value)} maxLength="2000" required/><button className="text-button" type="button" onClick={() => setEditingComment('')}>Cancel</button><button className="text-button" disabled={!editedText.trim()}>Save</button></form> : <><p>{comment.text}</p>{user?.role === 'listener' && String(comment.userId?._id) === String(user.id) && <div className="comment-actions"><button className="text-button" onClick={() => { setEditingComment(comment._id); setEditedText(comment.text); }}>Edit</button><button className="text-button danger" onClick={() => deleteComment(comment._id)}>Delete</button></div>}</>}</div></article>)}</div></div>
  </section>;
}

function CreatorDashboard() {
  const location = useLocation();
  const [dramas, setDramas] = useState([]);
  const [stats, setStats] = useState({ published: 0, likes: 0, plays: 0 });
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const { user, notifications, setNotifications, setUnreadCount } = useAuth();
  const reload = () => Promise.all([api('/dramas/mine'), api('/users/me/stats')]).then(([d, s]) => { setDramas(d.dramas); setStats(s); }).catch((reason) => setError(reason.message));
  useEffect(() => {
    if (location.pathname.endsWith('/notifications')) api('/users/me/notifications').then((data) => setNotifications(data.notifications)).catch((reason) => setError(reason.message));
    else reload();
  }, [location.pathname]);
  const setStatus = async (drama, status) => {
    try {
      const body = new FormData();
      Object.entries({ title: drama.title, shortDescription: drama.shortDescription, description: drama.description, genre: drama.genre, tags: (drama.tags || []).join(','), language: drama.language, duration: drama.duration, seriesId: drama.seriesId, episodeNumber: drama.episodeNumber, status }).forEach(([key, value]) => body.append(key, value ?? ''));
      await api(`/dramas/${drama._id}`, { method: 'PATCH', body });
      reload();
    } catch (reason) { setError(reason.message); }
  };
  const removeDrama = async (drama) => {
    if (!window.confirm(`Delete "${drama.title}" permanently?`)) return;
    try { await api(`/dramas/${drama._id}`, { method: 'DELETE' }); reload(); }
    catch (reason) { setError(reason.message); }
  };
  const markAllRead = async () => {
    try {
      await api('/users/me/notifications/read', { method: 'PATCH' });
      setNotifications((current) => current.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(0);
    } catch (reason) { setError(reason.message); }
  };
  if (location.pathname.endsWith('/upload')) return <UploadPage onDone={() => navigate('/creator/dashboard')}/>;
  if (location.pathname.endsWith('/profile')) return <ProfilePage/>;
  if (location.pathname.endsWith('/notifications')) return <section className="section dashboard-page"><div className="page-intro"><span className="eyebrow">INBOX</span><h1>Your <em>notifications.</em></h1><button className="text-button" onClick={markAllRead}>Mark all as read</button></div><ErrorMessage>{error}</ErrorMessage><NotificationList notifications={notifications}/></section>;
  return <section className="section dashboard-page"><div className="dashboard-welcome"><div className="avatar large">{user?.name?.slice(0, 1)}</div><div><span className="eyebrow">YOUR CREATOR STUDIO</span><h1>Welcome back, {user?.name?.split(' ')[0]}.</h1><p>Make room for another story.</p></div><Link className="button" to="/creator/upload"><Plus size={20}/> New audio drama</Link></div>
    <ErrorMessage>{error}</ErrorMessage><div className="stats-row"><Stat label="Published stories" value={stats.published}/><Stat label="Total plays" value={stats.plays}/><Stat label="Community likes" value={stats.likes}/></div>
    <div className="section-heading dashboard-list-heading"><div><span className="eyebrow">YOUR CATALOG</span><h2>My audio dramas</h2></div><div className="filter-chips">{['all', 'published', 'draft', 'unpublished'].map((status) => <button key={status} className={filter === status ? 'filter-chip active' : 'filter-chip'} onClick={() => setFilter(status)}>{status}</button>)}</div></div>
    <div className="manage-list">{dramas.filter((drama) => filter === 'all' || drama.status === filter).map((drama) => <article className="manage-card" key={drama._id}><img src={drama.coverImage || coverFallback} alt=""/><div className="manage-info"><span className={`status-badge status-${drama.status}`}>{drama.status}</span><h3>{drama.title}</h3><span>{drama.genre} · {drama.totalPlays} plays</span></div><div className="manage-actions"><Link className="text-button" to={`/creator/upload?edit=${drama._id}`} state={{ drama }}>Edit</Link><button className="text-button" onClick={() => setStatus(drama, drama.status === 'published' ? 'unpublished' : 'published')}>{drama.status === 'published' ? 'Unpublish' : 'Publish'}</button><button className="text-button danger" onClick={() => removeDrama(drama)}>Delete</button></div></article>)}{!dramas.length && <div className="empty"><Upload/><h3>Your next story starts here</h3><p>Upload an audio drama to start building your catalog.</p><Link className="button" to="/creator/upload">Upload a drama</Link></div>}</div>
  </section>;
}

function UploadPage({ onDone }) {
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const location = useLocation();
  const [existingDrama, setExistingDrama] = useState(location.state?.drama || null);
  const dramaId = new URLSearchParams(location.search).get('edit');
  const [loadingDrama, setLoadingDrama] = useState(Boolean(dramaId && !location.state?.drama));
  useEffect(() => {
    if (dramaId && !existingDrama) {
      setLoadingDrama(true);
      api('/dramas/mine').then((data) => {
          const drama = data.dramas.find((item) => item._id === dramaId) || null;
          setExistingDrama(drama);
          if (!drama) setError('Audio drama not found in your creator catalog');
        })
        .catch((reason) => setError(reason.message))
        .finally(() => setLoadingDrama(false));
    }
  }, [dramaId]);
  const submit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    data.set('status', event.nativeEvent.submitter?.value || 'published');
    if (!existingDrama && !data.get('audio')?.size) return setError('Choose an audio file before publishing');
    setBusy(true); setError('');
    try { await uploadDrama(data, setProgress, existingDrama ? `/dramas/${existingDrama._id}` : '/dramas', existingDrama ? 'PATCH' : 'POST'); onDone(); }
    catch (reason) { setError(reason.message); setBusy(false); }
  };
  return <section className="section upload-page"><div className="page-intro"><span className="eyebrow">THE CREATOR STUDIO</span><h1>{existingDrama ? <>Refine your <em>story.</em></> : <>Give your story <em>a voice.</em></>}</h1><p>Tell us about your audio drama. You can save it as a draft before publishing.</p></div>{loadingDrama ? <Loading label="Loading your drama…"/> : dramaId && !existingDrama ? <ErrorMessage>{error || 'Audio drama not found in your creator catalog'}</ErrorMessage> : <form className="upload-form" onSubmit={submit} encType="multipart/form-data">
    <div className="form-grid"><label>Audio drama title<input name="title" required maxLength="120" defaultValue={existingDrama?.title} placeholder="A title that pulls them in"/></label><label>Genre<select name="genre" required defaultValue={existingDrama?.genre || ''}><option value="" disabled>Choose a genre</option>{genres.map((genre) => <option key={genre}>{genre}</option>)}</select></label><label className="span-two">Short description<textarea name="shortDescription" required maxLength="240" rows="2" defaultValue={existingDrama?.shortDescription} placeholder="A quick introduction to your story"/></label><label className="span-two">Full story description<textarea name="description" rows="5" maxLength="10000" defaultValue={existingDrama?.description} placeholder="Set the scene. Introduce the world. What should listeners know?"/></label><label>Language<input name="language" defaultValue={existingDrama?.language || 'English'} maxLength="60"/></label><label>Series name (optional)<input name="seriesId" defaultValue={existingDrama?.seriesId} placeholder="Leave blank for a standalone story"/></label><label>Episode number<input name="episodeNumber" type="number" min="1" defaultValue={existingDrama?.episodeNumber || ''} placeholder="Optional"/></label><label>Cast / characters<input name="cast" defaultValue={(existingDrama?.cast || []).join(', ')} placeholder="Separate names with commas"/></label><label className="span-two">Tags<input name="tags" defaultValue={(existingDrama?.tags || []).join(', ')} placeholder="dreamlike, found family, late night (comma separated)"/></label><label>Cover artwork{existingDrama?.coverImage && <img className="existing-cover" src={existingDrama.coverImage} alt="Current cover"/>}<input name="cover" type="file" accept="image/*"/></label><label>Audio file{existingDrama && <span className="muted">Leave empty to keep the current audio.</span>}<input name="audio" type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg" required={!existingDrama} onChange={(event) => { if (event.target.files[0]) setAudioUrl(URL.createObjectURL(event.target.files[0])); }}/></label></div>
    {audioUrl && <div className="audio-preview"><span className="eyebrow">A QUICK PREVIEW</span><audio controls src={audioUrl}/></div>}<ErrorMessage>{error}</ErrorMessage>{busy && <div className="upload-progress"><div><span>Uploading your story…</span><span>{progress}%</span></div><progress value={progress} max="100"/></div>}<div className="upload-actions"><button className="button secondary" type="submit" value="draft">Save as draft</button><button className="button" type="submit" value={existingDrama?.status || 'published'} disabled={busy}>{existingDrama ? 'Save changes' : 'Publish story'} <Upload size={17}/></button></div>
  </form>}</section>;
}

function ListenerHome() {
  const [library, setLibrary] = useState({ liked: [], history: [] });
  const [dramas, setDramas] = useState([]);
  const [error, setError] = useState('');
  const { user, notifications, setNotifications, setUnreadCount } = useAuth();
  const location = useLocation();
  useEffect(() => {
    if (location.pathname.endsWith('/notifications')) {
      api('/users/me/notifications').then((data) => setNotifications(data.notifications)).catch((reason) => setError(reason.message));
      return;
    }
    if (location.pathname.endsWith('/library') || location.pathname.endsWith('/history')) {
      api('/users/me/library').then(setLibrary).catch((reason) => setError(reason.message));
      return;
    }
    Promise.all([api('/dramas?limit=8&sort=popular'), api('/users/me/library')]).then(([d, l]) => { setDramas(d.dramas); setLibrary(l); }).catch((reason) => setError(reason.message));
  }, [location.pathname]);
  const markAllRead = async () => {
    try {
      await api('/users/me/notifications/read', { method: 'PATCH' });
      setNotifications((current) => current.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(0);
    } catch (reason) { setError(reason.message); }
  };
  if (location.pathname.endsWith('/notifications')) return <section className="section dashboard-page"><div className="page-intro"><span className="eyebrow">YOUR UPDATES</span><h1>Notifications.</h1><button className="text-button" onClick={markAllRead}>Mark all as read</button></div><ErrorMessage>{error}</ErrorMessage><NotificationList notifications={notifications}/></section>;
  if (location.pathname.endsWith('/library') || location.pathname.endsWith('/history')) return <section className="section dashboard-page"><div className="page-intro"><span className="eyebrow">YOUR PERSONAL COLLECTION</span><h1>Your <em>library.</em></h1><p>Stories you love, and the worlds you can return to.</p></div><ErrorMessage>{error}</ErrorMessage><div className="section-heading"><div><span className="eyebrow">PICK UP WHERE YOU LEFT OFF</span><h2>Listening history</h2></div></div><DramaGrid dramas={library.history}/><div className="section-heading listener-heading"><div><span className="eyebrow">KEPT CLOSE</span><h2>Liked stories</h2></div></div><DramaGrid dramas={library.liked}/></section>;
  if (location.pathname.endsWith('/profile')) return <ProfilePage/>;
  return <section className="section dashboard-page"><div className="page-intro"><span className="eyebrow">YOUR LISTENING ROOM</span><h1>Good to have you, <em>{user?.name?.split(' ')[0]}.</em></h1><p>Find a new world, or return to one you love.</p></div><ErrorMessage>{error}</ErrorMessage>
    <div className="section-heading"><div><span className="eyebrow">PICK UP THE THREAD</span><h2>Continue listening</h2></div><Link className="arrow-link" to="/listener/library">Your library ↗</Link></div>{library.history.length ? <DramaGrid dramas={library.history.slice(0, 4)} compact/> : <p className="muted">Your listening history will show up here.</p>}
    <div className="section-heading listener-heading"><div><span className="eyebrow">LOVED BY LISTENERS</span><h2>Popular right now</h2></div><Link className="arrow-link" to="/explore">Browse all ↗</Link></div><DramaGrid dramas={dramas}/>
    <div className="section-heading listener-heading"><div><span className="eyebrow">SAVED FOR LATER</span><h2>Your liked stories</h2></div><Link className="arrow-link" to="/listener/library">See library ↗</Link></div>{library.liked.length ? <DramaGrid dramas={library.liked.slice(0, 4)} compact/> : <p className="muted">Tap the heart on a story to save it here.</p>}
  </section>;
}

function ProfilePage() {
  const { user, setUser } = useAuth();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const data = await api('/users/me', { method: 'PATCH', body: JSON.stringify({ name: form.get('name'), bio: form.get('bio') }) });
      setUser({ ...user, ...data.user });
      localStorage.setItem('echotales-user', JSON.stringify({ ...user, ...data.user }));
      setMessage('Profile updated.');
      setError('');
    } catch (reason) { setError(reason.message); setMessage(''); }
  };
  return <section className="section dashboard-page"><div className="page-intro"><span className="eyebrow">YOUR PROFILE</span><h1>Make it <em>yours.</em></h1></div><form className="upload-form profile-form" onSubmit={submit}><div className="form-grid"><label>Full name<input name="name" defaultValue={user?.name} required maxLength="80"/></label><label>Username<input defaultValue={`@${user?.username}`} disabled/></label><label className="span-two">Bio<textarea name="bio" defaultValue={user?.bio || ''} maxLength="500" rows="4" placeholder="Tell listeners a little about you."/></label></div><ErrorMessage>{error || message}</ErrorMessage><div className="upload-actions"><button className="button">Save profile</button></div></form></section>;
}

function NotificationList({ notifications }) {
  if (!notifications.length) return <div className="empty"><Bell/><h3>All quiet for now</h3><p>We’ll let you know when listeners find your work.</p></div>;
  return <div className="notification-list">{notifications.map((item) => <div key={item._id} className={`notification ${item.isRead ? '' : 'unread'}`}><div className="avatar">{item.senderId?.name?.slice(0, 1) || 'E'}</div><p><b>{item.senderId?.name || 'A listener'}</b> {item.message}<br/><small>{item.audioDramaId?.title} · {new Date(item.createdAt).toLocaleString()}</small></p></div>)}</div>;
}

function Stat({ label, value }) {
  return <div className="stat-card"><span className="eyebrow">{label}</span><b>{Number(value || 0).toLocaleString()}</b></div>;
}

function NotFound() {
  return <section className="section not-found"><AudioLines size={36}/><span className="eyebrow">OFF THE AIR</span><h1>This story isn't here.</h1><Link to="/" className="button">Back to home</Link></section>;
}

export default App;
