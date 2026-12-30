import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import toast from "react-hot-toast";
import { useAuthStore } from "../store/authStore";
import Input from "../components/common/Input";
import Button from "../components/common/Button";
import GoogleAuthButton from "../components/auth/GoogleAuthButton";

export default function LoginPage() {
  const navigate = useNavigate();
  const login = useAuthStore((s) => s.login);
  const isLoading = useAuthStore((s) => s.isLoading);
  const [form, setForm] = useState({ email: "", password: "" });

  const handleChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  const handleSubmit = async (e) => {
    e.preventDefault();
    const result = await login(form);
    if (result.success) {
      navigate("/");
    } else {
      toast.error(result.message);
    }
  };

  return (
    <div className="h-screen flex items-center justify-center app-chat-pattern px-4 transition-theme">
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center mb-8">
          <div className="w-12 h-12 rounded-2xl bg-app-accent flex items-center justify-center mb-2 shadow-md">
            <MessageCircle className="text-white" size={24} />
          </div>
          <p className="text-sm font-bold tracking-wide text-app-accent mb-2">ChitChat</p>
          <h1 className="text-xl font-semibold text-app-text dark:text-app-text-dark">Welcome back</h1>
          <p className="text-sm text-app-muted dark:text-app-muted-dark mt-1">Log in to keep the conversation going</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 bg-app-panel dark:bg-app-panel-dark p-6 rounded-2xl shadow-sm border border-app-border dark:border-app-border-dark">
          <Input
            label="Email"
            type="email"
            name="email"
            value={form.email}
            onChange={handleChange}
            placeholder="you@example.com"
            required
          />
          <Input
            label="Password"
            type="password"
            name="password"
            value={form.password}
            onChange={handleChange}
            placeholder="••••••••"
            required
          />
          <Button type="submit" isLoading={isLoading} className="w-full">
            Log in
          </Button>
        </form>

        {import.meta.env.VITE_GOOGLE_CLIENT_ID && (
          <>
            <div className="flex items-center gap-3 my-5">
              <div className="flex-1 h-px bg-app-border dark:bg-app-border-dark" />
              <span className="text-xs text-app-muted dark:text-app-muted-dark">or</span>
              <div className="flex-1 h-px bg-app-border dark:bg-app-border-dark" />
            </div>
            <GoogleAuthButton text="signin_with" />
          </>
        )}

        <p className="text-center text-sm text-app-muted dark:text-app-muted-dark mt-6">
          Don't have an account?{" "}
          <Link to="/register" className="text-app-accent-hover dark:text-app-accent font-medium hover:underline">
            Sign up
          </Link>
        </p>
      </div>
    </div>
  );
}
