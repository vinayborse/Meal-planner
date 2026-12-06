package com.gojo.recipemealplanner.controller;

import com.gojo.recipemealplanner.model.Recipe;
import com.gojo.recipemealplanner.model.User;
import com.gojo.recipemealplanner.repository.PlanRepository;
import com.gojo.recipemealplanner.repository.RecipeRepository;
import com.gojo.recipemealplanner.service.CurrentUserService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/recipes")
@CrossOrigin(origins = "*")
public class RecipeController {

    @Autowired
    private RecipeRepository recipeRepository;

    @Autowired
    private PlanRepository planRepository;

    @Autowired
    private CurrentUserService currentUserService;

    private volatile List<Recipe> cachedStarterRecipes;

    private List<Recipe> getStarterRecipesCached() {
        List<Recipe> cached = cachedStarterRecipes;
        if (cached == null || cached.isEmpty()) {
            List<Recipe> loaded = List.copyOf(recipeRepository.findByUserIdIsNull());
            if (!loaded.isEmpty()) {
                cachedStarterRecipes = loaded;
            }
            return loaded;
        }
        return cached;
    }

    // 1. Fetch starter recipes plus the signed-in user's own custom recipes
    @GetMapping
    @Transactional(readOnly = true)
    public List<Recipe> getAllRecipes(HttpServletRequest request) {
        List<Recipe> starters = getStarterRecipesCached();
        Optional<User> currentUser = currentUserService.getCurrentUser(request);
        if (currentUser.isEmpty()) {
            return starters;
        }
        List<Recipe> userRecipes = new ArrayList<>(recipeRepository.findByUser(currentUser.get()));
        if (userRecipes.isEmpty()) {
            return starters;
        }
        Collections.reverse(userRecipes);
        List<Recipe> visibleRecipes = new ArrayList<>(userRecipes.size() + starters.size());
        visibleRecipes.addAll(userRecipes);
        visibleRecipes.addAll(starters);
        return visibleRecipes;
    }

    // 2. Fetch single recipe by ID (starter recipe or owned by current user)
    @GetMapping("/{id}")
    @Transactional(readOnly = true)
    public ResponseEntity<?> getRecipeById(@PathVariable("id") Long id, HttpServletRequest request) {
        Optional<Recipe> recipeOpt = recipeRepository.findById(id);
        if (recipeOpt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("message", "Recipe not found with ID: " + id));
        }

        Recipe recipe = recipeOpt.get();
        if (recipe.getUser() != null) {
            Optional<User> currentUser = currentUserService.getCurrentUser(request);
            if (currentUser.isEmpty() || !recipe.getUser().getId().equals(currentUser.get().getId())) {
                return ResponseEntity.status(HttpStatus.FORBIDDEN)
                        .body(Map.of("message", "You do not have access to this recipe."));
            }
        }
        return ResponseEntity.ok(recipe);
    }

    // 3. Add single recipe owned by the signed-in user
    @PostMapping
    public ResponseEntity<?> addRecipe(@RequestBody Recipe recipe, HttpServletRequest request) {
        Optional<User> currentUser = currentUserService.getCurrentUser(request);
        if (currentUser.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to save your own recipes."));
        }

        if (recipe.getName() == null || recipe.getName().trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Recipe name is required"));
        }
        if (recipe.getIngredients() == null || recipe.getIngredients().trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Ingredients list is required"));
        }
        if (recipe.getInstructions() == null || recipe.getInstructions().trim().isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("message", "Cooking instructions are required"));
        }
        if (recipe.getPrepTime() == null || recipe.getPrepTime() <= 0) {
            recipe.setPrepTime(15); // default fallback
        }
        if (recipe.getServings() == null || recipe.getServings() <= 0) {
            recipe.setServings(2);
        }

        recipe.setId(null);
        recipe.setUser(currentUser.get());

        Recipe savedRecipe = recipeRepository.save(recipe);
        return ResponseEntity.status(HttpStatus.CREATED).body(savedRecipe);
    }

    // 4. Bulk save recipes owned by the signed-in user
    @PostMapping("/batch")
    public ResponseEntity<?> addMultipleRecipes(@RequestBody List<Recipe> recipes, HttpServletRequest request) {
        Optional<User> currentUser = currentUserService.getCurrentUser(request);
        if (currentUser.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to save recipes."));
        }

        User owner = currentUser.get();
        recipes.forEach(r -> {
            r.setId(null);
            r.setUser(owner);
            if (r.getServings() == null || r.getServings() <= 0) {
                r.setServings(2);
            }
        });
        List<Recipe> savedRecipes = recipeRepository.saveAll(recipes);
        return ResponseEntity.status(HttpStatus.CREATED).body(savedRecipes);
    }

    // 5. Delete custom recipe owned by the signed-in user and cascade delete its plan entries
    @DeleteMapping("/{id}")
    @Transactional
    public ResponseEntity<?> deleteRecipe(@PathVariable("id") Long id, HttpServletRequest request) {
        Optional<User> currentUser = currentUserService.getCurrentUser(request);
        if (currentUser.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", "Please sign in to delete your recipes."));
        }

        Optional<Recipe> recipeOpt = recipeRepository.findById(id);
        if (recipeOpt.isEmpty()) {
            return ResponseEntity.notFound().build();
        }

        Recipe recipe = recipeOpt.get();
        if (recipe.getUser() == null) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("message", "Built-in starter recipes cannot be deleted."));
        }
        if (!recipe.getUser().getId().equals(currentUser.get().getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("message", "You can only delete your own recipes."));
        }

        planRepository.deleteByRecipeId(id);
        recipeRepository.deleteById(id);
        return ResponseEntity.ok().build();
    }
}