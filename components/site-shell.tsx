"use client";

import { resumeAreaList } from '@/lib/use-list-history';
import Link from 'next/link';
import { Compass, CalendarDays, Heart, Users } from 'lucide-react';
import { useCompare, CompareProvider } from "@/lib/compare-context";
import { CommunityProvider } from "@/lib/community-context";
import { useParams, usePathname } from "next/navigation";
import { useCampFitInstall } from "./install-campfit";
import { Audience } from './audience';
import { Nav } from "@/components/nav";
import { Footer } from "@/components/footer";
import { CompareBar } from "@/components/compare-bar";
import { LangProvider } from "@/lib/i18n/lang-context";
import { AdSpot } from "@/components/ad-spot";
import { adPage } from "@/lib/ads";

export function SiteShell({ children }: { children: React.ReactNode }) {
  const install = useCampFitInstall();
  const pathname = usePathname();
  const { community = "denver" } = useParams<{ community?: string }>();
  const isAdmin = pathname.startsWith("/admin");

  if (isAdmin) return <>{children}</>;

  return (
    <LangProvider>
      <CommunityProvider slug={community} displayName={community}>
        <CompareProvider key={community} community={community}>
          <Nav install={install} />
          <Audience key={pathname} />
          <main className="flex-1">{children}</main>
          {/* Siblings need different keys, or the analytics frame outlives its page. */}
          {adPage(pathname) && <AdSpot key={'ad:' + pathname} />}
          <Footer install={install} />
          {(pathname==='/' || pathname.startsWith('/c/') || pathname==='/plan' || pathname==='/dashboard') &&
            <FamilyNav path={pathname} area={community}/>}
          {pathname.startsWith("/c/") && !pathname.endsWith("/compare") && <CompareBar />}
        </CompareProvider>
      </CommunityProvider>
    </LangProvider>
  );
}

function FamilyNav({path,area}:{path:string;area:string}) {
  const {compareList}=useCompare();
  if(compareList.length && path.startsWith('/c/') && !path.endsWith('/compare')) return null;
  const local=path.startsWith('/c/');
  const links=[
    {name:'Explore',href:local?'/c/'+area:'/',icon:Compass},
    ...(local?[{name:'Calendar',href:'/c/'+area+'/calendar',icon:CalendarDays}]:[]),
    {name:'Saved',href:'/dashboard',icon:Heart},
    {name:'Together',href:'/plan',icon:Users},
  ];
  return <nav aria-label="Family shortcuts" className="family-nav sm:hidden">
    {links.map(({icon:Icon,name,href})=><Link key={name} prefetch={false} href={href} onNavigate={()=>resumeAreaList(href)}
      aria-current={path===href?'page':undefined}>
      <Icon aria-hidden size={20}/>{name}
    </Link>)}
  </nav>;
}
