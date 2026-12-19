import {inject, onBeforeUnmount, provide, type InjectionKey} from 'vue';

export type LeaveCheck = () => boolean | Promise<boolean>;
const guards: InjectionKey<Set<LeaveCheck>> = Symbol('scope-access-checks');
export function provideAccessGuard(){
 const active = new Set<LeaveCheck>();
 provide(guards, active);
 return async () => {
   for(const check of active) if(!await check()) return false;
   return true;
 };
}
export function registerAccessGuard(check:LeaveCheck){
 const active = inject(guards,null);
 active?.add(check);
 onBeforeUnmount(()=>active?.delete(check));
}
