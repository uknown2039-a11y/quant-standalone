import { QuantLogo } from './QuantLogo.tsx';
import { useAuth } from '../context/AuthContext.tsx';

export function SignInView() {
  const { signIn, authError } = useAuth();

  return (
    <div className="min-h-screen w-full bg-[#d60000] text-black flex flex-col items-center justify-center px-6 py-12">
      <div className="w-full max-w-xl flex flex-col items-center text-center">
        <QuantLogo heightClass="h-14 sm:h-20" />

        <h1 className="mt-10 font-serif text-base sm:text-xl tracking-[0.04em] uppercase text-white font-normal">
          CONVERT YOUR BOOKS TO AUDIO BOOKS
        </h1>

        <button
          onClick={() => void signIn()}
          className="mt-8 w-full max-w-md h-44 sm:h-48 rounded-2xl bg-black hover:bg-[#111113] active:scale-[0.99] text-white font-serif text-lg sm:text-xl tracking-[0.06em] uppercase flex items-center justify-center transition-all cursor-pointer shadow-xl"
        >
          CONTINUE WITH GOOGLE
        </button>

        {authError && (
          <p className="mt-6 text-sm text-white bg-black/80 px-4 py-2.5 rounded-lg max-w-md">
            {authError}
          </p>
        )}
      </div>
    </div>
  );
}
