package com.gojo.recipemealplanner.controller;

import com.gojo.recipemealplanner.model.PlanEntry;
import com.gojo.recipemealplanner.model.Recipe;
import com.gojo.recipemealplanner.model.User;
import com.gojo.recipemealplanner.repository.PlanRepository;
import com.gojo.recipemealplanner.repository.RecipeRepository;
import com.gojo.recipemealplanner.service.CurrentUserService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/plans")
@CrossOrigin(origins = "*")
public class PlanController {

    private final PlanRepository planRepository;
    private final RecipeRepository recipeRepository;
    private final CurrentUserService currentUserService;

    public PlanController(PlanRepository planRepository,
                          RecipeRepository recipeRepository,
                          CurrentUserService currentUserService) {
        this.planRepository = planRepository;
        this.recipeRepository = recipeRepository;
        this.currentUserService = currentUserService;
    }

    // 1. Get all scheduled meals for the currently signed-in user
    @GetMapping
    @Transactional(readOnly = true)
    public List<PlanEntry> getAllPlans(HttpServletRequest request) {
        return currentUserService.getCurrentUser(request)
                .map(planRepository::findByUser)
                .orElseGet(List::of);
    }

    // 2. Schedule a recipe to a specific day for the signed-in user
    @PostMapping
    public ResponseEntity<?> createPlan(@RequestBody PlanEntry planEntry, HttpServletRequest request) {
        Optional<User> currentUser = currentUserService.getCurrentUser(request);
        if (currentUser.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to save your weekly meal plan."));
        }

        if (planEntry.getDay() == null || planEntry.getDay().trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Day of the week is required!"));
        }
        if (planEntry.getRecipeId() == null) {
            return ResponseEntity.badRequest().body(Map.of("message", "Recipe ID is required!"));
        }

        Optional<Recipe> recipeOpt = recipeRepository.findById(planEntry.getRecipeId());
        if (recipeOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND)
                    .body(Map.of("message", "Referenced recipe does not exist with ID: " + planEntry.getRecipeId()));
        }

        Recipe recipe = recipeOpt.get();
        if (recipe.getUser() != null && !recipe.getUser().getId().equals(currentUser.get().getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("message", "You cannot schedule another user's private recipe."));
        }

        planEntry.setId(null);
        planEntry.setUser(currentUser.get());

        PlanEntry saved = planRepository.save(planEntry);
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    // 3. Delete a single planned entry owned by the signed-in user
    @DeleteMapping("/{id}")
    public ResponseEntity<?> deletePlan(@PathVariable("id") Long id, HttpServletRequest request) {
        Optional<User> currentUser = currentUserService.getCurrentUser(request);
        if (currentUser.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to update your weekly meal plan."));
        }

        Optional<PlanEntry> planOpt = planRepository.findByIdAndUser(id, currentUser.get());
        if (planOpt.isPresent()) {
            planRepository.delete(planOpt.get());
            return ResponseEntity.ok().build();
        }
        return ResponseEntity.notFound().build();
    }

    // 4. Clear only the signed-in user's weekly schedule
    @DeleteMapping("/clear")
    public ResponseEntity<?> clearAllPlans(HttpServletRequest request) {
        Optional<User> currentUser = currentUserService.getCurrentUser(request);
        if (currentUser.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to clear your weekly meal plan."));
        }

        planRepository.deleteByUser(currentUser.get());
        return ResponseEntity.ok(Map.of("message", "Weekly meal schedule cleared successfully."));
    }
}