import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { useAuthStore } from "../../store/authStore";

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID;

let scriptPromise = null;
const loadGisScript = () => {
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = resolve;
      script.onerror = () => {
        scriptPromise = null;
        reject(new Error("Failed to load Google sign-in"));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
};

export default function GoogleAuthButton({ text = "signin_with" }) {
  const navigate = useNavigate();
  const containerRef = useRef(null);

  useEffect(() => {
    if (!CLIENT_ID || !containerRef.current) return;
    let cancelled = false;

    loadGisScript()
      .then(() => {
        if (cancelled || !window.google?.accounts?.id || !containerRef.current) return;
        window.google.accounts.id.initialize({
          client_id: CLIENT_ID,
          callback: async (response) => {
            const result = await useAuthStore.getState().loginWithGoogle(response.credential);
            if (result.success) {
              navigate("/");
            } else {
              toast.error(result.message);
            }
          },
        });
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: "outline",
          size: "large",
          width: 320,
          text,
          shape: "pill",
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [navigate, text]);

  if (!CLIENT_ID) return null;
  return <div ref={containerRef} className="flex justify-center" />;
}