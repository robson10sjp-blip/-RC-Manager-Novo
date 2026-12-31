import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  onAuthStateChanged,
} from "firebase/auth";

import { auth } from "../firebase/config";
import ForgotPasswordModal from "../components/ForgotPasswordModal.jsx";
import { configureOfflineUnlock, verifyOfflinePassword } from "../services/offlineUnlock.js";
import "../styles/login-premium.css";

const allowedDestinations = new Set([
  "/dashboard", "/clientes", "/produtos", "/vendas", "/estoque",
  "/financeiro", "/despesas", "/fornecedores", "/inteligencia",
]);

export default function LoginPage({
  offlineUnlockUser = null,
  offlineRecord = null,
  offlineRecordError = "",
  offlineSetupRequired = false,
  offlineSetupOnline = false,
  offlineAccount = null,
  onOfflineUnlock,
  onOfflineConfigured,
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const [mode, setMode] = useState("login");
  const [form, setForm] = useState(() => ({
    name: "",
    email: offlineUnlockUser?.email || offlineAccount?.email || "",
    password: "",
    confirmPassword: "",
  }));
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [showReset, setShowReset] = useState(false);
  const submittingRef = useRef(false);

  const isOfflineUnlock = Boolean(offlineUnlockUser);
  const isRegister = mode === "register";
  const defaultDestination = allowedDestinations.has(location.pathname)
    ? location.pathname
    : "/dashboard";

  useEffect(() => onAuthStateChanged(auth, (user) => {
    const destination = searchParams.get("returnTo");
    if (user && !submittingRef.current && !loading && !isOfflineUnlock && !offlineSetupRequired) {
      navigate(allowedDestinations.has(destination) ? destination : defaultDestination, { replace: true });
    }
  }), [defaultDestination, isOfflineUnlock, loading, navigate, offlineSetupRequired, searchParams]);

  const buttonText = useMemo(() => {
    if (loading) {
      return isRegister ? "Criando conta..." : "Entrando...";
    }

    return isRegister ? "Cadastrar" : "Entrar";
  }, [isRegister, loading]);

  function updateField(event) {
    const { name, value } = event.target;

    setForm((current) => ({
      ...current,
      [name]: value,
    }));

    setError("");
    setMessage("");
  }

  function changeMode(nextMode) {
    setMode(nextMode);
    setError("");
    setMessage("");
    setShowPassword(false);
    setShowConfirmPassword(false);
  }

  function translateAuthError(authError) {
    const code = authError?.code || "";

    const messages = {
      "auth/invalid-email": "Digite um e-mail válido.",
      "auth/missing-password": "Digite sua senha.",
      "auth/weak-password": "A senha precisa ter pelo menos 6 caracteres.",
      "auth/email-already-in-use": "Este e-mail já está cadastrado.",
      "auth/invalid-credential": "E-mail ou senha incorretos.",
      "auth/user-not-found": "Usuário não encontrado.",
      "auth/wrong-password": "E-mail ou senha incorretos.",
      "auth/too-many-requests":
        "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
      "auth/network-request-failed":
        "Falha de conexão. Verifique sua internet.",
    };

    return messages[code] || authError?.message || "Não foi possível concluir.";
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setMessage("");

    const email = form.email.trim();
    const password = form.password;

    if (!email) {
      setError("Digite seu e-mail.");
      return;
    }

    if (!password) {
      setError("Digite sua senha.");
      return;
    }

    if (password.length < 6) {
      setError("A senha precisa ter pelo menos 6 caracteres.");
      return;
    }

    if (isOfflineUnlock) {
      const valid = await verifyOfflinePassword(
        offlineUnlockUser,
        password,
        offlineRecord
      );
      if (!valid) {
        setError("Senha incorreta. Seus dados continuam bloqueados.");
        return;
      }
      setForm((current) => ({ ...current, password: "" }));
      onOfflineUnlock?.();
      return;
    }

    if (offlineSetupRequired && !offlineSetupOnline) {
      setError("Conecte-se à internet para fazer o primeiro login e habilitar o acesso offline neste aparelho.");
      return;
    }

    if (isRegister) {
      if (!form.name.trim()) {
        setError("Digite seu nome.");
        return;
      }

      if (password !== form.confirmPassword) {
        setError("As senhas não são iguais.");
        return;
      }
    }

    submittingRef.current = true;
    try {
      setLoading(true);

      if (isRegister) {
        const credential = await createUserWithEmailAndPassword(
          auth,
          email,
          password
        );

        await updateProfile(credential.user, {
          displayName: form.name.trim(),
        });
        setMessage("Conta criada com sucesso!");
        try {
          await configureOfflineUnlock(credential.user, password);
          onOfflineConfigured?.(credential.user);
        } catch (offlineError) {
          console.error("Não foi possível configurar o acesso offline:", offlineError);
          window.alert("A conta foi criada, mas o acesso offline não pôde ser configurado neste aparelho.");
        }
      } else {
        const credential = await signInWithEmailAndPassword(auth, email, password);
        try {
          await configureOfflineUnlock(credential.user, password);
          onOfflineConfigured?.(credential.user);
        } catch (offlineError) {
          console.error("Não foi possível atualizar o acesso offline:", offlineError);
          window.alert("Login válido, mas o acesso offline não pôde ser configurado neste aparelho.");
        }
      }
      setForm((current) => ({ ...current, password: "" }));

      const requestedDestination = searchParams.get("returnTo");
      navigate(
        allowedDestinations.has(requestedDestination)
          ? requestedDestination
          : defaultDestination,
        { replace: true }
      );
    } catch (authError) {
      console.error("Erro de autenticação:", authError);
      setError(translateAuthError(authError));
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  }

  return (
    <main className="rc-login-page">
      <div className="rc-login-light rc-login-light-one" />
      <div className="rc-login-light rc-login-light-two" />

      <section className="rc-login-card">
        <header className="rc-login-brand">
          <div className="rc-login-logo-shell">
            <img
              src="/icon-512.png"
              alt="Logo RC Confecções"
              className="rc-login-logo"
            />
          </div>

          <div className="rc-login-title-box">
            <h1>
              <span>RC</span> Manager
            </h1>
            <p>Sistema Inteligente de Gestão da RC Confecções</p>
          </div>
        </header>

        {isOfflineUnlock && (
          <div className="rc-login-alert success" role="status">
            Acesso offline deste aparelho · {offlineUnlockUser.email}
          </div>
        )}
        {offlineSetupRequired && (
          <div className="rc-login-alert error" role="alert">
            {offlineSetupOnline
              ? "Faça login com internet para habilitar o acesso offline neste aparelho."
              : "Este aparelho ainda não foi habilitado. Conecte-se à internet para fazer o primeiro login."}
          </div>
        )}
        {offlineRecordError && <div className="rc-login-alert error" role="alert">{offlineRecordError}</div>}

        {!isOfflineUnlock && !offlineSetupRequired && <div className="rc-login-tabs" role="tablist">
          <button
            type="button"
            className={mode === "login" ? "active" : ""}
            onClick={() => changeMode("login")}
          >
            Entrar
          </button>

          <button
            type="button"
            className={mode === "register" ? "active" : ""}
            onClick={() => changeMode("register")}
          >
            Cadastrar
          </button>
        </div>}

        <form onSubmit={handleSubmit} className="rc-login-form">
          {isRegister && (
            <label className="rc-login-field">
              <span>Nome</span>
              <div className="rc-login-input-wrap">
                <span className="rc-login-input-icon">👤</span>
                <input
                  type="text"
                  name="name"
                  value={form.name}
                  onChange={updateField}
                  placeholder="Digite seu nome"
                  autoComplete="name"
                  disabled={loading}
                />
              </div>
            </label>
          )}

          <label className="rc-login-field">
            <span>E-mail</span>
            <div className="rc-login-input-wrap">
              <span className="rc-login-input-icon">✉</span>
              <input
                type="email"
                name="email"
                value={form.email}
                onChange={updateField}
                placeholder="Digite seu e-mail"
                autoComplete="email"
                disabled={loading || isOfflineUnlock || Boolean(offlineSetupRequired && offlineAccount)}
              />
            </div>
          </label>

          <label className="rc-login-field">
            <span>Senha</span>
            <div className="rc-login-input-wrap">
              <span className="rc-login-input-icon">🔒</span>
              <input
                type={showPassword ? "text" : "password"}
                name="password"
                value={form.password}
                onChange={updateField}
                placeholder="Digite sua senha"
                autoComplete={isRegister ? "new-password" : "current-password"}
                disabled={loading}
              />

              <button
                type="button"
                className="rc-login-eye"
                onClick={() => setShowPassword((current) => !current)}
                aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
              >
                {showPassword ? "🙈" : "👁"}
              </button>
            </div>
          </label>

          {isRegister && (
            <label className="rc-login-field">
              <span>Confirmar senha</span>
              <div className="rc-login-input-wrap">
                <span className="rc-login-input-icon">🔐</span>
                <input
                  type={showConfirmPassword ? "text" : "password"}
                  name="confirmPassword"
                  value={form.confirmPassword}
                  onChange={updateField}
                  placeholder="Digite novamente sua senha"
                  autoComplete="new-password"
                  disabled={loading}
                />

                <button
                  type="button"
                  className="rc-login-eye"
                  onClick={() =>
                    setShowConfirmPassword((current) => !current)
                  }
                  aria-label={
                    showConfirmPassword
                      ? "Ocultar confirmação"
                      : "Mostrar confirmação"
                  }
                >
                  {showConfirmPassword ? "🙈" : "👁"}
                </button>
              </div>
            </label>
          )}

          {!isRegister && !isOfflineUnlock && !offlineSetupRequired && (
            <button
              type="button"
              className="rc-login-forgot"
              onClick={() => setShowReset(true)}
              disabled={loading}
            >
              Esqueci minha senha?
            </button>
          )}

          {error && <div className="rc-login-alert error" role="alert">{error}</div>}
          {message && <div className="rc-login-alert success" role="status">{message}</div>}

          <button
            type="submit"
            className="rc-login-submit"
            disabled={loading || (offlineSetupRequired && !offlineSetupOnline) || Boolean(offlineRecordError && !offlineSetupOnline)}
          >
            <span>{isRegister ? "➕" : "↪"}</span>
            {isOfflineUnlock ? (loading ? "Desbloqueando..." : "Desbloquear") : buttonText}
          </button>
        </form>

        <div className="rc-login-security">
          <span>◇</span>
          <p>Seus dados ficam seguros e protegidos na nuvem.</p>
        </div>

        <footer className="rc-login-footer">
          <img src="/icon-192.png" alt="" />
          <span>© RC Confecções • Todos os direitos reservados</span>
        </footer>
      </section>
      {showReset && (
        <ForgotPasswordModal
          initialEmail={form.email}
          onClose={() => setShowReset(false)}
        />
      )}
    </main>
  );
}
