import { motion } from "framer-motion";
import {
  ArrowRight,
  BadgeCheck,
  CreditCard,
  MapPin,
  Play,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useAuth } from "@/hooks/use-auth";
import logo from "@/assets/logo.svg";

const cities = [
  { name: "Paris", emoji: "🗼", members: "1 240" },
  { name: "Lyon", emoji: "🦁", members: "480" },
  { name: "Marseille", emoji: "⛵", members: "610" },
  { name: "Bordeaux", emoji: "🍷", members: "395" },
  { name: "Lille", emoji: "🧇", members: "290" },
  { name: "Toulouse", emoji: "🚀", members: "340" },
];

const features = [
  {
    icon: Play,
    title: "Vidéos 100 % débloquées",
    text: "Tout le catalogue accessible en qualité maximale, sans pub ni limite de temps. Ton contenu, ta ville, ton rythme.",
  },
  {
    icon: MapPin,
    title: "Forum par ville",
    text: "Des fils de discussion privés pour chaque ville : échange avec les membres près de toi, plans, conseils, bons coins.",
  },
  {
    icon: ShieldCheck,
    title: "Paiement sécurisé",
    text: "Paiement par carte via Stripe, 3-D Secure inclus. Aucune donnée bancaire n'est stockée sur la plateforme.",
  },
  {
    icon: BadgeCheck,
    title: "Accès instantané",
    text: "Premium activé dès la confirmation du paiement, valable 30 jours, renouvelable quand tu veux.",
  },
];

const fadeUp = {
  initial: { opacity: 0, y: 24 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-80px" },
  transition: { duration: 0.55 },
};

export default function Landing() {
  const { isAuthenticated, isLoading } = useAuth();

  const ctaHref = isAuthenticated ? "/dashboard" : "/auth";
  const ctaLabel = isAuthenticated
    ? "Ouvrir mon espace"
    : "Commencer — accès invité";

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Ambient glow */}
      <div className="pointer-events-none fixed inset-0 beubeu-glow" aria-hidden />

      {/* Nav */}
      <header className="relative z-10 border-b border-border/60 bg-background/70 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <a href="/" className="flex items-center gap-2.5">
            <img src={logo} alt="Beubeuland" className="size-8 rounded-lg" />
            <span className="text-lg font-bold tracking-tight">
              Beubeu<span className="text-primary">land</span>
            </span>
          </a>
          <nav className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
            <a href="#features" className="transition-colors hover:text-foreground">Fonctionnalités</a>
            <a href="#cities" className="transition-colors hover:text-foreground">Villes</a>
            <a href="#premium" className="transition-colors hover:text-foreground">Premium</a>
          </nav>
          <div className="flex items-center gap-2">
            {!isLoading && isAuthenticated ? (
              <Button asChild size="sm" className="cursor-pointer">
                <a href="/dashboard">
                  Mon espace <ArrowRight className="ml-1 size-4" />
                </a>
              </Button>
            ) : (
              <>
                <Button asChild variant="ghost" size="sm" className="hidden cursor-pointer sm:inline-flex">
                  <a href="/auth">Se connecter</a>
                </Button>
                <Button asChild size="sm" className="cursor-pointer">
                  <a href="/auth">
                    Commencer <ArrowRight className="ml-1 size-4" />
                  </a>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative z-10 beubeu-grid">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center px-4 pb-20 pt-20 text-center sm:px-6 sm:pt-28">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <Badge variant="outline" className="mb-6 gap-1.5 border-primary/40 bg-primary/10 px-3 py-1 text-primary">
              <Sparkles className="size-3.5" />
              Contenu réservé aux 18+ — débloque en un paiement
            </Badge>
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.08 }}
            className="max-w-3xl text-4xl font-extrabold leading-[1.08] tracking-tight sm:text-6xl"
          >
            Beubeuland,{" "}
            <span className="text-glow bg-gradient-to-r from-primary via-fuchsia-500 to-cyan-400 bg-clip-text text-transparent">
              la plateforme
            </span>{" "}
            qui débloque ta ville
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.16 }}
            className="mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg"
          >
            Vidéos exclusives débloquées et forum privé par ville. Un seul
            paiement de <span className="font-semibold text-foreground">9,90 €</span> pour 30
            jours d'accès Premium — sans abonnement caché.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.24 }}
            className="mt-8 flex flex-col items-center gap-3 sm:flex-row"
          >
            <Button asChild size="lg" className="h-12 cursor-pointer gap-2 px-7 text-base shadow-lg shadow-primary/25">
              <a href={ctaHref}>
                <CreditCard className="size-5" />
                {ctaLabel}
              </a>
            </Button>
            <Button asChild size="lg" variant="outline" className="h-12 cursor-pointer gap-2 px-7 text-base">
              <a href="#premium">Voir le Premium</a>
            </Button>
          </motion.div>

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.5, delay: 0.32 }}
            className="mt-4 flex items-center gap-1.5 text-xs text-muted-foreground"
          >
            <ShieldCheck className="size-3.5 text-emerald-500" />
            Paiement sécurisé Stripe · 3-D Secure · aucune donnée bancaire stockée
          </motion.p>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="relative z-10 py-20">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <motion.div {...fadeUp} className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Tout est débloqué avec Premium
            </h2>
            <p className="mt-3 text-muted-foreground">
              Pas d'abonnement, pas d'engagement : un paiement, 30 jours d'accès complet.
            </p>
          </motion.div>

          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {features.map((f, i) => (
              <motion.div
                key={f.title}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-80px" }}
                transition={{ duration: 0.5, delay: i * 0.08 }}
              >
                <Card className="h-full border-border/70 bg-card/60 shadow-none backdrop-blur transition-colors hover:border-primary/40">
                  <CardContent className="flex h-full flex-col gap-3 p-6">
                    <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <f.icon className="size-5" />
                    </div>
                    <h3 className="font-semibold">{f.title}</h3>
                    <p className="text-sm leading-relaxed text-muted-foreground">{f.text}</p>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Cities */}
      <section id="cities" className="relative z-10 py-20">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <motion.div {...fadeUp} className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Le forum de ta ville
            </h2>
            <p className="mt-3 text-muted-foreground">
              Des communautés privées, réservées aux membres Premium.
            </p>
          </motion.div>

          <div className="mt-12 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {cities.map((c, i) => (
              <motion.div
                key={c.name}
                initial={{ opacity: 0, y: 18 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.45, delay: i * 0.06 }}
              >
                <Card className="border-border/70 bg-card/60 text-center shadow-none backdrop-blur transition-colors hover:border-primary/40">
                  <CardContent className="flex flex-col items-center gap-1.5 p-5">
                    <span className="text-3xl">{c.emoji}</span>
                    <span className="font-semibold">{c.name}</span>
                    <span className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Users className="size-3" />
                      {c.members} membres
                    </span>
                  </CardContent>
                </Card>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Premium pricing */}
      <section id="premium" className="relative z-10 py-20">
        <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
          <motion.div {...fadeUp} className="mx-auto max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Un prix. Un accès total.
            </h2>
            <p className="mt-3 text-muted-foreground">
              9,90 € pour 30 jours. Pas d'abonnement récurrent, jamais.
            </p>
          </motion.div>

          <motion.div {...fadeUp} className="mx-auto mt-12 max-w-md">
            <Card className="relative overflow-hidden border-primary/50 bg-card/70 shadow-xl shadow-primary/10 backdrop-blur">
              <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary via-fuchsia-500 to-cyan-400" />
              <CardContent className="flex flex-col items-center gap-6 p-8 text-center">
                <Badge className="bg-primary/15 text-primary hover:bg-primary/15">30 jours d'accès</Badge>
                <div className="flex items-end gap-1">
                  <span className="text-5xl font-extrabold tracking-tight">9,90 €</span>
                  <span className="pb-1.5 text-sm text-muted-foreground">/ 30 jours</span>
                </div>
                <ul className="w-full space-y-2.5 text-left text-sm">
                  {[
                    "Toutes les vidéos débloquées",
                    "Forum privé par ville",
                    "Accès instantané après paiement",
                    "Reçu par email · sans engagement",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2">
                      <BadgeCheck className="mt-0.5 size-4 shrink-0 text-emerald-500" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                <Button asChild size="lg" className="h-12 w-full cursor-pointer gap-2 text-base shadow-lg shadow-primary/25">
                  <a href={ctaHref}>
                    <CreditCard className="size-5" />
                    Débloquer maintenant
                  </a>
                </Button>
                <p className="text-xs text-muted-foreground">
                  Paiement unique · carte bancaire · 3-D Secure
                </p>
              </CardContent>
            </Card>
          </motion.div>
        </div>
      </section>

      {/* Footer */}
      <footer className="relative z-10 border-t border-border/60 py-10">
        <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-4 px-4 text-sm text-muted-foreground sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <img src={logo} alt="Beubeuland" className="size-6 rounded-md" />
            <span className="font-semibold text-foreground">Beubeuland</span>
          </div>
          <p className="text-xs">Contenu réservé aux 18+ · Paiements traités par Stripe</p>
          <div className="flex items-center gap-4">
            <a href="/dashboard" className="transition-colors hover:text-foreground">Espace membre</a>
            <a href="/auth" className="transition-colors hover:text-foreground">Connexion</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
